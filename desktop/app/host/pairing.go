package host

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"math/big"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf16"
)

type editorRequest struct {
	id, project, projectID, origin string
	canRemember                    bool
	code, ticket                   string
	expires                        time.Time
}

var tabPattern = regexp.MustCompile("^[a-fA-F0-9-]{36}$")

func (h *Host) removeEditor(id string) {
	rest := slices.DeleteFunc(h.editors, func(e *editorRequest) bool { return e.id == id })
	if len(rest) != len(h.editors) {
		h.requester = nil
		h.editors = rest
		h.notify()
	}
}

func (h *Host) Reject(id string) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.removeEditor(id)
	return nil
}

// Approval and the replacement of any saved pairing are a single transition.
// The matching number is display-only; neither it nor a suggestion is a ticket.
func (h *Host) Approve(assistantID, editorID, key string, remember bool) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.expire()
	var editor *editorRequest
	for _, e := range h.editors {
		if e.id == editorID {
			editor = e
			break
		}
	}
	a := h.lookup(assistantID)
	if remember && (editor == nil || !editor.canRemember || a == nil || a.label != "Codex") {
		return errors.New("Choose Codex and a supported website browser.")
	}
	if h.closed || editor == nil || a == nil {
		return errors.New("Choose a running assistant and a current project request.")
	}
	if h.active != nil {
		return errors.New("Disconnect the current session before switching.")
	}
	if key != "" && (h.requester == nil || h.requester.key != key || h.requester.id != a.id) {
		return errors.New("The chat request changed. Check the assistant and try again.")
	}
	var browserKey string
	if remember {
		var err error
		browserKey, err = h.remembered.remember()
		if err != nil {
			return errors.New("Couldn’t remember this browser. Uncheck Remember pairing to connect once.")
		}
	}
	h.removeEditor(editor.id)
	h.activate(a, editor, browserKey, nil)
	return nil
}

func (h *Host) activate(a *assistant, e *editorRequest, browserKey string, attempt *invitation) {
	h.requester = nil
	h.active = &grant{
		assistant: a, editor: e, bridge: newBridge(h.cfg.Version, h.cfg.Fingerprint),
		token: sessionKey(), browserKey: browserKey, attempt: attempt, collected: attempt != nil,
		mode: "read-only", until: time.Now().Add(lease), done: make(chan struct{}),
	}
	h.notify()
}

func (h *Host) pairCode(short bool) string {
	low := 100000
	if short {
		low = 100
	}
	for {
		n, err := rand.Int(rand.Reader, big.NewInt(int64(low*9)))
		if err != nil {
			panic(err)
		}
		code := strconv.Itoa(low + int(n.Int64()))
		if !slices.ContainsFunc(h.editors, func(e *editorRequest) bool { return e.code == code }) {
			return code
		}
	}
}

func jsonResponse(w http.ResponseWriter, status int, result map[string]any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(result)
}

func (h *Host) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Host != h.address || !strings.HasPrefix(r.RequestURI, "/") || strings.HasPrefix(r.RequestURI, "//") {
		jsonResponse(w, 403, failure("Unexpected host."))
		return
	}
	path, api := strings.CutPrefix(r.URL.EscapedPath(), "/mcp")
	if !api || !strings.HasPrefix(path, "/") {
		ServeEditor(w, r, h.cfg.Editor)
		return
	}
	origin := r.Header.Get("Origin")
	if len(r.Header.Values("Origin")) != 1 || (origin != h.url && origin != h.cfg.Website) {
		jsonResponse(w, 403, failure("Unexpected editor origin."))
		return
	}
	if r.URL.RawQuery != "" && path != "/preview-image" {
		jsonResponse(w, 404, failure("Unknown editor route."))
		return
	}
	switch path {
	case "/approve", "/permission", "/poll", "/result", "/preview-image", "/revoke",
		"/pair", "/pair/status", "/pair/cancel", "/codex/ready", "/codex/connect", "/codex/leave":
	default:
		jsonResponse(w, 404, failure("Unknown editor route."))
		return
	}
	headers := w.Header()
	headers.Set("Access-Control-Allow-Origin", origin)
	headers.Set("Vary", "Origin")
	if r.Method == http.MethodOptions {
		headers.Set("Access-Control-Allow-Methods", "POST")
		headers.Set("Access-Control-Allow-Headers", "authorization, content-type")
		if r.Header.Get("Access-Control-Request-Private-Network") == "true" {
			headers.Set("Access-Control-Allow-Private-Network", "true")
		}
		w.WriteHeader(204)
		return
	}
	media := "application/json"
	if path == "/preview-image" {
		media = "image/png"
	}
	if r.Method != http.MethodPost || r.Header.Get("Content-Type") != media || len(r.Header.Values("Content-Type")) != 1 || len(r.Header.Values("Authorization")) > 1 {
		jsonResponse(w, 400, failure("Expected an editor request."))
		return
	}
	limit := int64(4096)
	switch path {
	case "/preview-image", "/result":
		limit = 524288
	case "/pair":
		limit = 2048
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, limit))
	var data map[string]any
	if path != "/preview-image" && err == nil {
		err = json.Unmarshal(body, &data)
	}
	if err != nil || (data == nil && path != "/preview-image") {
		jsonResponse(w, 400, failure("Invalid or interrupted editor request."))
		return
	}
	status, result := h.dispatch(path, origin, r.Header.Get("Authorization"), data, r.URL.Query(), body)
	jsonResponse(w, status, result)
}

func authorized(auth, token string) bool {
	return token != "" && subtle.ConstantTimeCompare([]byte(auth), []byte("Bearer "+token)) == 1
}

// Limits on identifiers follow the editor's JavaScript UTF-16 lengths.
func fits(value string, limit int) bool {
	return value != "" && len(utf16.Encode([]rune(value))) <= limit
}

func (h *Host) dispatch(path, origin, auth string, data map[string]any, query url.Values, body []byte) (int, map[string]any) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		// A 403 on /codex/ready tells the website to erase its pairing.
		// A shutdown racing the last heartbeat is only temporary.
		return 503, failure("Pliant Connector is stopping.")
	}
	h.expire()
	projectID, _ := data["projectId"].(string)
	tabID, _ := data["tabId"].(string)
	if strings.HasPrefix(path, "/codex/") {
		if origin != h.cfg.Website || !h.remembered.trusted(auth) {
			return 403, failure("Pair this browser again.")
		}
		if !tabPattern.MatchString(tabID) || !fits(projectID, 128) {
			return 400, failure("Invalid editor.")
		}
		switch path {
		case "/codex/ready":
			return 200, h.remembered.ready(tabID, projectID)
		case "/codex/leave":
			h.remembered.leave(tabID)
			return 200, map[string]any{}
		}
	}
	switch path {
	case "/pair", "/codex/connect":
		if data["protocol"] != float64(1) || data["schema"] != h.cfg.Fingerprint {
			return 409, failure("The editor and connector need compatible versions. Save your work before updating either one.")
		}
		project, _ := data["project"].(string)
		if !fits(projectID, 128) || !fits(project, 255) || strings.TrimSpace(project) == "" {
			return 400, failure("Check the project name.")
		}
		if len(h.editors) >= 8 {
			return 429, failure("Dismiss older requests in Pliant Connector.")
		}
		e := &editorRequest{id: hostUUID(), project: project, projectID: projectID, origin: origin}
		if path == "/codex/connect" {
			offer, _ := data["offer"].(string)
			attempt := h.remembered.claim(tabID, projectID, offer)
			if attempt == nil || h.active != nil || len(h.editors) > 0 || h.requester == nil || h.requester.id != attempt.id || h.lookup(attempt.id) == nil {
				return 403, failure("Check the project and chat in Pliant Connector.")
			}
			e.expires = attempt.until
			h.activate(h.lookup(attempt.id), e, "", attempt)
			return 200, map[string]any{"assistant": h.active.assistant.label, "token": h.active.token}
		}
		h.remembered.cancel()
		e.canRemember = origin == h.cfg.Website && data["rememberCodex"] == true
		e.code = h.pairCode(data["codeDigits"] == float64(3))
		e.ticket = sessionKey()
		e.expires = time.Now().Add(2 * time.Minute)
		h.editors = append(h.editors, e)
		h.notify()
		return 200, map[string]any{"code": e.code, "ticket": e.ticket}
	case "/pair/status", "/pair/cancel":
		for _, e := range h.editors {
			if e.origin == origin && authorized(auth, e.ticket) {
				if path == "/pair/cancel" {
					h.removeEditor(e.id)
				}
				return 200, map[string]any{"pending": true}
			}
		}
		g := h.active
		if g == nil || g.collected || g.editor.origin != origin || !authorized(auth, g.editor.ticket) {
			return 403, failure("Pairing declined or expired. Connect again.")
		}
		g.collected = true
		if path == "/pair/cancel" {
			h.release()
			return 200, map[string]any{}
		}
		result := map[string]any{"assistant": g.assistant.label, "token": g.token}
		if g.browserKey != "" {
			result["browserKey"] = g.browserKey
			g.browserKey = ""
		}
		return 200, result
	}
	g := h.active
	if g == nil || !g.collected || origin != g.editor.origin || !authorized(auth, g.token) {
		return 403, failure("Connection expired. Connect again.")
	}
	if path == "/revoke" {
		h.release()
		return 200, map[string]any{}
	}
	if g.attempt != nil && !h.remembered.valid(g.attempt) {
		h.release()
		return 403, failure("Connection expired. Connect again.")
	}
	if path != "/preview-image" && projectID != g.editor.projectID {
		h.release()
		return 403, failure("Project changed. Connect again.")
	}
	client, _ := data["client"].(string)
	if path == "/preview-image" {
		client = query.Get("client")
	}
	if path == "/approve" {
		if g.client != "" || !fits(client, 128) || data["editing"] != false {
			return 403, failure("Start a fresh connection in read-only mode.")
		}
		g.client = client
	} else if g.client == "" || client != g.client {
		return 403, failure("Connection expired. Connect again.")
	}
	if g.stopping != "" && path == "/permission" {
		return 403, failure("Disconnecting.")
	}
	if g.stopping == "cancel" && path == "/poll" {
		data["ready"] = false
	}
	status, result := g.bridge.editor(path, data, query, body)
	if status < 200 || status >= 300 {
		if status == 403 || path == "/approve" {
			h.release()
		}
		return status, result
	}
	switch path {
	case "/permission":
		g.editing = result["editing"] == true
		g.mode = "read-only"
		if g.editing {
			if data["mode"] == "direct" {
				g.mode = "direct"
			} else {
				g.mode = "review"
			}
		}
		h.notify()
	case "/poll":
		g.ready = true
		g.until = time.Now().Add(lease)
		if name, ok := data["projectName"].(string); ok && fits(name, 255) && strings.TrimSpace(name) != "" && g.editor.project != name {
			g.editor.project = name
			h.notify()
		}
		if busy := data["busy"] == true; busy != g.busy {
			g.busy = busy
			h.notify()
		}
		if g.stopping == "cancel" || (g.stopping == "wait" && g.requests == 0 && result["job"] == nil) {
			result["stopping"] = g.stopping
		}
	}
	return status, result
}
