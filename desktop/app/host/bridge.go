package host

import (
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"net/url"
	"sync"
	"time"
)

const (
	jobTimeout  = 12 * time.Second
	jobWindow   = jobTimeout - 2*time.Second
	interrupted = "Agent disconnected during request. Use list_agent_jobs to recover."
)

// One in-memory bridge per grant. Host owns the origin, bearer token, client,
// project and heartbeat checks. The bridge only exchanges jobs for this grant.
// A tool call releases mu before waiting, so the editor can always revoke it.
type bridge struct {
	mu                                    sync.Mutex
	version, fingerprint, session         string
	approved, editing, editorBusy, closed bool
	pending                               *request
}

type request struct {
	ctx       context.Context
	id, name  string
	input     checkedCall
	deadline  time.Time
	delivered bool
	image     *previewImage
	done      chan map[string]any
}

type previewImage struct {
	width, height uint32
	data          []byte
}

func newBridge(version, fingerprint string) *bridge {
	return &bridge{version: version, fingerprint: fingerprint, session: hostUUID()}
}

func (b *bridge) finish(result map[string]any) {
	if b.pending != nil {
		b.pending.done <- result
		b.pending = nil
	}
}

func (b *bridge) close() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.closed = true
	b.finish(failure("Access revoked. Approve a new connection in the editor."))
}

func (b *bridge) status() map[string]any {
	state := "read_only"
	if b.editing {
		state = "editing"
	}
	return map[string]any{
		"ok": true,
		"value": map[string]any{
			"state": state, "protocols": []int{1}, "protocol": 1, "sessionId": b.session,
			"buildVersion": b.version, "schemaFingerprint": b.fingerprint,
			"busy": b.pending != nil || b.editorBusy, "requestPending": b.pending != nil,
			"editorBusy": b.editorBusy,
		},
	}
}

func (b *bridge) call(ctx context.Context, name string, args json.RawMessage) map[string]any {
	// Host validates status before choosing the grant. All other tools must
	// pass the same schemas (including defaults and refinements) as dev.
	var input checkedCall
	if name != connectionStatus {
		var err error
		input, err = validateCall(name, args)
		if err != nil {
			return failure("Malformed request: " + err.Error())
		}
	}
	r, result := b.enqueue(ctx, name, input)
	if r == nil {
		return result
	}

	var message string
	select {
	case value := <-r.done:
		return value
	case <-ctx.Done():
		message = interrupted
	case <-time.After(jobTimeout):
		message = "Operation timed out. Inspect the scene before retrying."
	}

	// Cancellation or timeout may race a delivered receipt. Resolve exactly
	// once, without touching any subsequent request.
	b.mu.Lock()
	if b.pending == r {
		b.finish(failure(message))
	}
	b.mu.Unlock()
	return <-r.done
}

func (b *bridge) enqueue(ctx context.Context, name string, input checkedCall) (*request, map[string]any) {
	b.mu.Lock()
	defer b.mu.Unlock()
	switch {
	case ctx.Err() != nil:
		return nil, failure(interrupted)
	case b.closed || !b.approved:
		return nil, failure("Approve connection in the active editor first.")
	case name == connectionStatus:
		return nil, b.status()
	case input.Write && !b.editing:
		return nil, failure("Read-only connection. Enable editing in the browser.")
	case b.pending != nil:
		return nil, failure("busy: another agent operation is active.")
	}

	r := &request{
		ctx: ctx, name: name, input: input, id: hostUUID(),
		deadline: time.Now().Add(jobWindow), done: make(chan map[string]any, 1),
	}
	b.pending = r
	return r, nil
}

func (b *bridge) editor(path string, data map[string]any, query url.Values, body []byte) (int, map[string]any) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.closed || (!b.approved && path != "/approve") {
		return 403, failure("This editor has not been approved.")
	}
	if b.pending != nil && b.pending.ctx.Err() != nil {
		b.finish(failure(interrupted))
	}
	switch path {
	case "/approve":
		if b.approved || data["editing"] != false {
			return 403, failure("Start a fresh connection in read-only mode.")
		}
		b.approved = true
		return 200, map[string]any{"approved": true, "editing": false}
	case "/permission":
		b.editing = data["editing"] == true
		if !b.editing && b.pending != nil && b.pending.input.Write {
			b.finish(failure("Editing permission revoked."))
		}
		return 200, map[string]any{"approved": true, "editing": b.editing}
	case "/poll":
		b.editorBusy = data["busy"] == true
		var job any
		if r := b.pending; r != nil {
			if data["resume"] == true && r.delivered {
				b.finish(failure("Editor connection was interrupted. Inspect the scene before retrying."))
			} else if !r.delivered && data["ready"] != false && time.Now().Before(r.deadline) {
				r.delivered = true
				job = map[string]any{
					"id": r.id, "name": r.name, "args": r.input.Args, "write": r.input.Write,
					"requestFingerprint": r.input.fingerprint(), "deadline": r.deadline.UnixMilli(),
				}
			}
		}
		return 200, map[string]any{"approved": true, "editing": b.editing, "job": job}
	case "/preview-image":
		return b.upload(query.Get("id"), body)
	case "/result":
		r := b.pending
		if r == nil || !r.delivered || data["id"] != r.id {
			break
		}
		if len(body) > 524288 || (r.input.Image && len(body) > 65536) {
			return 413, failure("Editor result exceeds the request limit.")
		}
		if busy, ok := data["busy"].(bool); ok {
			b.editorBusy = busy
		}
		result, _ := data["result"].(map[string]any)
		if _, ok := result["ok"].(bool); !ok {
			return 400, failure("Invalid editor result.")
		}
		// Only accept image bytes from the checked, separate PNG channel.
		delete(result, "image")
		if r.input.Image && result["ok"] == true {
			if !r.image.attach(result) {
				result = failure("Missing preview image or inconsistent metadata.")
			}
		}
		b.finish(result)
		return 200, map[string]any{}
	}
	return 409, failure("Request expired or unsupported.")
}

func (b *bridge) upload(id string, png []byte) (int, map[string]any) {
	r := b.pending
	if r == nil || !r.delivered || r.id != id || !r.input.Image || r.image != nil || !time.Now().Before(r.deadline) {
		return 403, failure("Preview upload is not authorised for this request.")
	}
	if len(png) > 524288 {
		return 413, failure("Preview exceeds 512 KiB.")
	}
	if len(png) < 33 || string(png[:8]) != "\x89PNG\r\n\x1a\n" || string(png[12:16]) != "IHDR" {
		return 400, failure("Invalid PNG or dimensions.")
	}
	w, h := binary.BigEndian.Uint32(png[16:20]), binary.BigEndian.Uint32(png[20:24])
	if w < 64 || w > 512 || h < 64 || h > 512 || (r.name != "get_preview_image" && (r.input.Args["width"] != float64(w) || r.input.Args["height"] != float64(h))) {
		return 400, failure("Invalid PNG or dimensions.")
	}
	r.image = &previewImage{w, h, png}
	return 200, map[string]any{}
}

func (img *previewImage) attach(result map[string]any) bool {
	value, _ := result["value"].(map[string]any)
	if img == nil || value["bytes"] != float64(len(img.data)) || value["mimeType"] != "image/png" ||
		value["width"] != float64(img.width) || value["height"] != float64(img.height) {
		return false
	}
	result["image"] = map[string]any{"data": base64.StdEncoding.EncodeToString(img.data), "mimeType": "image/png"}
	return true
}
