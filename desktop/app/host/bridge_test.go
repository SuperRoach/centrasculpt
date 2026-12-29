package host

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/png"
	"net/url"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

func openBridge(t *testing.T) *bridge {
	t.Helper()
	b := newBridge("preview", "fingerprint")
	if code, _ := b.editor("/approve", map[string]any{"editing": false}, nil, nil); code != 200 {
		t.Fatal("expected read-only approval")
	}
	return b
}

func queueCall(t *testing.T, b *bridge, ctx context.Context, name, raw string) <-chan map[string]any {
	t.Helper()
	out := make(chan map[string]any, 1)
	go func() { out <- b.call(ctx, name, json.RawMessage(raw)) }()
	synctest.Wait()
	if b.pending == nil {
		t.Fatalf("expected %s to be queued, received %+v", name, <-out)
	}
	return out
}

func takeJob(t *testing.T, b *bridge) map[string]any {
	t.Helper()
	code, result := b.editor("/poll", nil, nil, nil)
	job, ok := result["job"].(map[string]any)
	if code != 200 || !ok {
		t.Fatalf("expected a job, got %d %+v", code, result)
	}
	return job
}

func TestBridgeJobLifecycle(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		b := openBridge(t)
		ctx := t.Context()
		undo := json.RawMessage(`{"expectedRevision":"v1"}`)
		if res := b.call(ctx, "undo", undo); res["ok"] != false {
			t.Fatal("read-only connection allowed an edit")
		}
		status := func() map[string]any { return b.call(ctx, connectionStatus, nil)["value"].(map[string]any) }
		if s := status(); s["state"] != "read_only" || s["busy"] != false || s["schemaFingerprint"] != "fingerprint" {
			t.Fatalf("unexpected status %+v", s)
		}
		b.editor("/permission", map[string]any{"editing": true}, nil, nil)
		out := queueCall(t, b, ctx, "undo", string(undo))
		if s := status(); s["state"] != "editing" || s["requestPending"] != true {
			t.Fatal(s)
		}
		if res := b.call(ctx, "scene_summary", json.RawMessage("{}")); res["ok"] != false {
			t.Fatal("overlapping request accepted")
		}
		if _, poll := b.editor("/poll", map[string]any{"ready": false}, nil, nil); poll["job"] != nil {
			t.Fatal("delivered to busy editor")
		}
		job := takeJob(t, b)
		if job["write"] != true || job["deadline"] != time.Now().Add(10*time.Second).UnixMilli() {
			t.Fatal(job)
		}
		if _, poll := b.editor("/poll", nil, nil, nil); poll["job"] != nil {
			t.Fatal("duplicate delivery")
		}
		data := map[string]any{"id": "stale", "busy": true, "result": map[string]any{"ok": true}}
		if code, _ := b.editor("/result", data, nil, nil); code != 409 {
			t.Fatal("stale result accepted")
		}
		data["id"] = job["id"]
		if code, _ := b.editor("/result", data, nil, make([]byte, 65537)); code != 200 {
			t.Fatal("legitimate large receipt rejected")
		}
		if res := <-out; res["ok"] != true {
			t.Fatal(res)
		}
		if s := status(); s["busy"] != true || s["requestPending"] != false || s["editorBusy"] != true {
			t.Fatal(s)
		}
		out = queueCall(t, b, ctx, "undo", string(undo))
		b.editor("/permission", map[string]any{"editing": false}, nil, nil)
		if res := <-out; res["ok"] != false || b.pending != nil {
			t.Fatalf("pending write survived revoke: %+v", res)
		}
	})
}

func TestBridgeInterruptions(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		b := openBridge(t)
		ctx, cancel := context.WithCancel(t.Context())
		out := queueCall(t, b, ctx, "scene_summary", "{}")
		cancel()
		if _, poll := b.editor("/poll", nil, nil, nil); poll["job"] != nil {
			t.Fatal("delivered cancelled work")
		}
		if res := <-out; res["ok"] != false {
			t.Fatal(res)
		}

		out = queueCall(t, b, t.Context(), "scene_summary", "{}")
		takeJob(t, b)
		b.editor("/poll", map[string]any{"resume": true}, nil, nil)
		if res := <-out; res["ok"] != false {
			t.Fatal(res)
		}

		out = queueCall(t, b, t.Context(), "scene_summary", "{}")
		time.Sleep(11 * time.Second)
		if _, poll := b.editor("/poll", nil, nil, nil); poll["job"] != nil {
			t.Fatal("delivered expired work")
		}
		if res := <-out; !strings.Contains(res["error"].(map[string]any)["message"].(string), "timed out") {
			t.Fatal(res)
		}

		out = queueCall(t, b, t.Context(), "scene_summary", "{}")
		b.close()
		if res := <-out; res["ok"] != false {
			t.Fatal(res)
		}
		if code, _ := b.editor("/approve", map[string]any{"editing": false}, nil, nil); code != 403 {
			t.Fatal("reopened closed grant")
		}
	})
}

func TestBridgePreview(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		b := openBridge(t)
		var buf bytes.Buffer
		if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 64, 64))); err != nil {
			t.Fatal(err)
		}
		picture := buf.Bytes()
		for _, valid := range []bool{false, true} {
			out := queueCall(t, b, t.Context(), "capture_scene_preview", `{"width":64,"height":64}`)
			id := takeJob(t, b)["id"].(string)
			query := url.Values{"id": []string{id}}
			upload := func(p []byte) int { code, _ := b.editor("/preview-image", nil, query, p); return code }
			if upload([]byte("bad")) != 400 || upload(make([]byte, 524289)) != 413 || upload(picture) != 200 || upload(picture) != 403 {
				t.Fatal("preview validation failed")
			}
			size := len(picture)
			if !valid {
				size++
			}
			data := map[string]any{"id": id, "result": map[string]any{"ok": true, "value": map[string]any{
				"bytes": float64(size), "mimeType": "image/png", "width": float64(64), "height": float64(64),
			}}}
			if code, _ := b.editor("/result", data, nil, make([]byte, 65537)); code != 413 {
				t.Fatal("oversized metadata accepted")
			}
			if code, _ := b.editor("/result", data, nil, nil); code != 200 {
				t.Fatal(code)
			}
			res := <-out
			if res["ok"] != valid {
				t.Fatalf("inconsistent image metadata handling, valid=%t", valid)
			}
			if valid && res["image"].(map[string]any)["data"] != base64.StdEncoding.EncodeToString(picture) {
				t.Fatal("wrong image")
			}
		}
	})
}
