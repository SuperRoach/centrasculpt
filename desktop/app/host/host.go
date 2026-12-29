// Package host owns the loopback editor and one assistant grant at a time.
// Nothing in the web editor can approve an assistant or read its IPC locator.
package host

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"sync"
	"time"
)

const (
	lease            = 10 * time.Second
	requestWindow    = time.Minute
	connectionStatus = "get_connection_status"
)

type Config struct {
	Dir, Editor, Website, Version, Fingerprint string
	Port                                       int // Set to 43126 for the installed app. Zero selects a temporary test port.
	OnChange                                   func()
}

type assistant struct {
	id, label, name string
}

type suggestion struct {
	id, key   string
	until     time.Time
	ambiguous bool
}

type grant struct {
	assistant                                 *assistant
	editor                                    *editorRequest
	bridge                                    *bridge
	token, browserKey, client, mode, stopping string
	collected, ready, editing, busy           bool
	requests                                  int
	attempt                                   *invitation
	until                                     time.Time
	done                                      chan struct{}
}

// mu serializes grant changes with editor requests. Never wait on a tool call,
// a UI callback or IPC cleanup while holding it.
type Host struct {
	cfg          Config
	url, address string
	server       *http.Server
	stopIPC      func()
	once         sync.Once
	stop         chan struct{}
	changed      chan struct{}

	mu          sync.Mutex
	closed      bool
	assistants  []*assistant
	numbers     map[string]int
	editors     []*editorRequest
	requester   *suggestion
	lastRelease string
	cooldown    time.Time
	remembered  browserPairing
	active      *grant
}

func sessionKey() string {
	var key [32]byte
	rand.Read(key[:])
	return hex.EncodeToString(key[:])
}

func hostUUID() string {
	var b [16]byte
	rand.Read(b[:])
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
}

func failure(message string) map[string]any {
	return map[string]any{"ok": false, "error": map[string]any{"code": "agent_access", "message": message}}
}

func Start(cfg Config) (*Host, error) {
	if cfg.Website == "" {
		cfg.Website = "https://pliantsculpt.com"
	}
	site, err := url.Parse(cfg.Website)
	if err != nil || site.Scheme != "https" || site.Hostname() == "" || cfg.Website != "https://"+site.Host ||
		cfg.Editor == "" || cfg.Dir == "" || cfg.Fingerprint == "" {
		return nil, errors.New("Expected a built editor, settings directory, schema and one exact HTTPS origin.")
	}
	listener, err := net.Listen("tcp4", net.JoinHostPort("127.0.0.1", strconv.Itoa(cfg.Port)))
	if err != nil {
		return nil, err
	}
	h := &Host{
		cfg: cfg, address: listener.Addr().String(), numbers: make(map[string]int),
		stop: make(chan struct{}), changed: make(chan struct{}, 1),
		remembered: loadPairing(cfg.Dir, cfg.Website),
	}
	h.url = "http://" + h.address
	h.server = &http.Server{
		Handler: h, ReadTimeout: 15 * time.Second, ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout: time.Minute, MaxHeaderBytes: 16384,
	}
	h.stopIPC, err = ServeAssistants(cfg.Dir, cfg.Fingerprint, h.attach, h.detach, h.call)
	if err != nil {
		listener.Close()
		return nil, err
	}
	go h.server.Serve(listener)
	go h.watch()
	return h, nil
}

func (h *Host) URL() string { return h.url }

func (h *Host) watch() {
	ticker := time.NewTicker(500 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-h.stop:
			return
		case <-ticker.C:
			h.mu.Lock()
			h.expire()
			h.mu.Unlock()
		case <-h.changed:
			if h.cfg.OnChange != nil {
				h.cfg.OnChange()
			}
		}
	}
}

func (h *Host) notify() {
	if !h.closed {
		select {
		case h.changed <- struct{}{}:
		default:
		}
	}
}

func (h *Host) Close() error {
	var err error
	h.once.Do(func() {
		h.mu.Lock()
		h.closed = true
		close(h.stop)
		h.editors = nil
		h.release()
		h.mu.Unlock()
		err = h.server.Close()
		h.stopIPC()
	})
	return err
}

func (h *Host) attach(id, label string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		return
	}
	h.numbers[label]++
	h.assistants = append(h.assistants, &assistant{id, label, fmt.Sprintf("%s %d", label, h.numbers[label])})
	h.notify()
}

func (h *Host) detach(id string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.assistants = slices.DeleteFunc(h.assistants, func(a *assistant) bool { return a.id == id })
	if h.requester != nil && h.requester.id == id {
		h.requester = nil
	}
	if h.active != nil && h.active.assistant.id == id {
		h.release()
	}
	h.notify()
}

func (h *Host) lookup(id string) *assistant {
	for _, a := range h.assistants {
		if a.id == id {
			return a
		}
	}
	return nil
}

func (g *grant) working() bool { return g != nil && (g.requests > 0 || g.busy) }

func (h *Host) Busy() bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.active.working()
}

// Snapshot copies just the public state. Neither the WebView nor its events
// receive project tickets, grant tokens or the remembered browser key.
func (h *Host) Snapshot() map[string]any {
	h.mu.Lock()
	defer h.mu.Unlock()
	assistants := make([]map[string]any, 0, len(h.assistants))
	for _, a := range h.assistants {
		assistants = append(assistants, map[string]any{"id": a.id, "label": a.label, "connectionName": a.name})
	}
	editors := make([]map[string]any, 0, len(h.editors))
	for _, e := range h.editors {
		editors = append(editors, map[string]any{"id": e.id, "project": e.project, "origin": e.origin, "code": e.code, "canRemember": e.canRemember})
	}
	out := map[string]any{
		"rememberedCodex": h.remembered.enabled(), "assistants": assistants, "editors": editors,
		"requester": nil, "active": nil, "switching": false,
	}
	if r := h.requester; r != nil {
		item := map[string]any{"until": r.until.UnixMilli()}
		if r.ambiguous {
			item["ambiguous"] = true
		} else {
			item["assistantId"] = r.id
			item["key"] = r.key
		}
		out["requester"] = item
	}
	if g := h.active; g != nil {
		out["switching"] = g.stopping != ""
		out["active"] = map[string]any{
			"assistantId": g.assistant.id, "editorId": g.editor.id, "label": g.assistant.label,
			"origin": g.editor.origin, "project": g.editor.project, "busy": g.working(),
			"editing": g.editing, "mode": g.mode,
		}
	}
	return out
}

func (h *Host) release() {
	if g := h.active; g != nil {
		h.remembered.cancel()
		h.lastRelease = g.assistant.id
		h.cooldown = time.Now().Add(lease)
		h.requester = nil
		h.active = nil
		g.bridge.close()
		close(g.done)
		h.notify()
	}
}

func (h *Host) expire() {
	now := time.Now()
	if h.requester != nil && !now.Before(h.requester.until) {
		h.requester = nil
		h.notify()
	}
	remaining := slices.DeleteFunc(h.editors, func(e *editorRequest) bool { return !now.Before(e.expires) })
	if len(remaining) != len(h.editors) {
		h.requester = nil
		h.editors = remaining
		h.notify()
	}
	if h.active != nil && !now.Before(h.active.until) {
		h.release()
	}
}

func (h *Host) Disconnect(cancel bool) error {
	h.mu.Lock()
	g := h.active
	if g == nil || g.client == "" {
		h.release()
		h.mu.Unlock()
		return nil
	}
	if cancel {
		g.stopping = "cancel"
	} else if g.stopping == "" {
		g.stopping = "wait"
	}
	h.notify()
	h.mu.Unlock()
	select {
	case <-g.done:
		return nil
	case <-time.After(30 * time.Second):
		return errors.New("Work is still stopping. Check the editor before switching.")
	}
}

func (h *Host) ForgetCodex() error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.active != nil {
		h.active.browserKey = ""
	}
	err := h.remembered.forget()
	h.notify()
	return err
}

// Passive status and scene calls can suggest a chat, never start pairing.
func (h *Host) noteRequester(a *assistant, status bool) {
	if h.closed || h.active != nil || a.label != "Codex" {
		return
	}
	if status && len(h.editors) == 0 && h.lastRelease == a.id && time.Now().Before(h.cooldown) {
		return
	}
	until := time.Now().Add(requestWindow)
	if h.requester == nil {
		h.requester = &suggestion{id: a.id, key: hostUUID(), until: until}
	} else if h.requester.id == a.id {
		h.requester.until = until
		return
	} else if h.requester.ambiguous {
		return
	} else {
		h.requester = &suggestion{ambiguous: true, until: until}
		h.remembered.cancel()
	}
	h.notify()
}

// Only the explicit connect_to_pliant call may invite a paired browser.
// Keep waiting until its first poll, so a successful status is immediately usable.
func (h *Host) connectCodex(ctx context.Context, a *assistant) string {
	if a.label != "Codex" {
		return "Use Codex to request pairing."
	}
	if g := h.active; g != nil {
		if g.attempt != nil && !g.ready && g.assistant != a {
			h.remembered.cancel()
		}
		if g.assistant != a || g.client == "" {
			return "Another connection is in progress. Check Pliant Connector."
		}
		return ""
	}
	h.noteRequester(a, false)
	if len(h.editors) > 0 || h.requester == nil || h.requester.id != a.id {
		return ""
	}
	attempt := h.remembered.start(ctx, a.id)
	if attempt == nil {
		return ""
	}
	tick := time.NewTicker(75 * time.Millisecond)
	defer tick.Stop()
	for !h.closed && h.lookup(a.id) == a && h.remembered.valid(attempt) {
		if g := h.active; g != nil && g.attempt == attempt {
			if g.ready {
				g.attempt = nil
				h.remembered.cancel()
				return ""
			}
		} else if g != nil || len(h.editors) > 0 || h.requester == nil || h.requester.id != a.id {
			break
		}
		h.mu.Unlock()
		select {
		case <-tick.C:
		case <-ctx.Done():
		case <-h.stop:
		}
		h.mu.Lock()
	}
	if h.active != nil && h.active.attempt == attempt {
		h.release()
	}
	if h.remembered.request == attempt {
		h.remembered.cancel()
	}
	return ""
}

func (h *Host) call(ctx context.Context, id, name string, args json.RawMessage) map[string]any {
	if name == connectionStatus && !validStatusArgs(args) {
		return failure("Invalid connection status request.")
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	h.expire()
	a := h.lookup(id)
	if h.closed || a == nil {
		return failure("Disconnected. Check the project before retrying.")
	}
	switch name {
	case "connect_to_pliant":
		var input map[string]any
		if json.Unmarshal(args, &input) != nil || input == nil || len(input) != 0 {
			return failure("This connection request takes no arguments.")
		}
		if message := h.connectCodex(ctx, a); message != "" {
			return failure(message)
		}
		name = connectionStatus
	case connectionStatus:
		var input map[string]any
		if json.Unmarshal(args, &input) != nil || input == nil {
			return failure("Invalid connection status request.")
		}
		if _, ok := input["selectSessionId"]; ok {
			return failure("Use Pliant Connector to choose the assistant and editor.")
		}
	}
	if h.closed || h.lookup(id) != a || ctx.Err() != nil {
		return failure("Request interrupted. Check the project before retrying.")
	}
	g := h.active
	status := name == connectionStatus
	shortID := id[:min(8, len(id))]
	// A remembered tab still needs its first poll and an unambiguous
	// invitation. Do not give a second concurrent tool call early access.
	if g == nil || g.assistant != a || g.client == "" || g.attempt != nil || g.stopping != "" {
		if status || name == "scene_summary" {
			h.noteRequester(a, status)
		}
		action := "In Pliant Connector, choose " + a.name + " if asked. Check the project and matching number, then connect."
		if h.requester != nil && h.requester.id == id {
			action = "Pliant detected " + a.name + ". Choose Pliant → Connect assistant… in the editor if needed. Confirm the matching number and project in Pliant Connector. Access starts read-only."
		}
		if !status {
			return failure(action)
		}
		return map[string]any{"ok": true, "value": map[string]any{
			"state": "approval_required", "connectionId": shortID, "connectionName": a.name, "nextAction": action,
		}}
	}
	g.requests++
	h.notify()
	h.mu.Unlock()
	result := g.bridge.call(ctx, name, args)
	h.mu.Lock()
	g.requests--
	h.notify()
	if g != h.active {
		return failure("Approval expired. Check the project before retrying.")
	}
	if status && result["ok"] == true {
		value, ok := result["value"].(map[string]any)
		if !ok {
			return failure("Invalid connection state.")
		}
		value["connectionId"] = shortID
		value["connectionName"] = a.name
		value["mode"] = g.mode
		value["origin"] = g.editor.origin
		action := "Read-only. The user can enable editing in the editor."
		switch g.mode {
		case "review":
			action = "Wait for approval before applying a reviewed action."
		case "direct":
			action = "Direct editing is enabled for this session."
		}
		value["nextAction"] = action
	}
	return result
}
