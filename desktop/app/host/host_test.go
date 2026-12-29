package host

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const testSite = "https://preview.example"

type hostFixture struct {
	*Host
	t      *testing.T
	client *http.Client
	origin string
}

func startFixture(t *testing.T, dir string) *hostFixture {
	t.Helper()
	h, err := Start(Config{Dir: dir, Editor: t.TempDir(), Website: testSite, Version: "test", Fingerprint: "current"})
	if err != nil {
		t.Fatal(err)
	}
	client := &http.Client{Timeout: 3 * time.Second}
	t.Cleanup(func() {
		client.CloseIdleConnections()
		if err := h.Close(); err != nil {
			t.Error(err)
		}
	})
	h.attach("codex-one", "Codex")
	h.attach("codex-two", "Codex")
	return &hostFixture{h, t, client, testSite}
}

func (f *hostFixture) post(path string, data map[string]any, token string, want int) map[string]any {
	f.t.Helper()
	body, err := json.Marshal(data)
	if err != nil {
		f.t.Fatal(err)
	}
	req, err := http.NewRequest("POST", f.URL()+"/mcp/"+path, bytes.NewReader(body))
	if err != nil {
		f.t.Fatal(err)
	}
	req.Header.Set("Origin", f.origin)
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := f.client.Do(req)
	if err != nil {
		f.t.Fatal(err)
	}
	defer resp.Body.Close()
	var result map[string]any
	if err = json.NewDecoder(resp.Body).Decode(&result); err != nil {
		f.t.Fatal(err)
	}
	if resp.StatusCode != want {
		f.t.Fatalf("%s returned %d, expected %d: %v", path, resp.StatusCode, want, result["error"])
	}
	return result
}

func pairInput() map[string]any {
	return map[string]any{"protocol": 1, "schema": "current", "codeDigits": 3, "rememberCodex": true, "project": "Sample case", "projectId": "case"}
}

func (f *hostFixture) pair(remember bool) (string, string) {
	f.t.Helper()
	result := f.post("pair", pairInput(), "", 200)
	ticket := result["ticket"].(string)
	code := result["code"].(string)
	editor := f.Snapshot()["editors"].([]map[string]any)[0]["id"].(string)
	if len(code) != 3 || !hexKey.MatchString(ticket) {
		f.t.Fatal("invalid match number or ticket")
	}
	if f.Approve("codex-one", code, "", false) == nil {
		f.t.Fatal("a match number cannot approve a project")
	}
	if !remember && f.origin == f.URL() && f.Approve("codex-one", editor, "", true) == nil {
		f.t.Fatal("remembered an offline editor")
	}
	if err := f.Approve("codex-one", editor, "", remember); err != nil {
		f.t.Fatal(err)
	}
	f.post("pair/status", map[string]any{}, code, 403)
	session := f.post("pair/status", map[string]any{}, ticket, 200)
	f.post("pair/status", map[string]any{}, ticket, 403)
	token := session["token"].(string)
	key, _ := session["browserKey"].(string)
	if !hexKey.MatchString(token) || hexKey.MatchString(key) != remember {
		f.t.Fatal("missing or unexpected credentials")
	}
	snapshot, _ := json.Marshal(f.Snapshot())
	for _, secret := range []string{ticket, token, key} {
		if secret != "" && bytes.Contains(snapshot, []byte(secret)) {
			f.t.Fatal("credential in UI snapshot")
		}
	}
	return token, key
}

func (f *hostFixture) callTool(id, name string) map[string]any {
	return f.call(f.t.Context(), id, name, json.RawMessage("{}"))
}

func TestHostHTTPGuards(t *testing.T) {
	f := startFixture(t, t.TempDir())
	req, _ := http.NewRequest("OPTIONS", f.URL()+"/mcp/pair", nil)
	req.Header.Set("Origin", testSite)
	req.Header.Set("Access-Control-Request-Private-Network", "true")
	resp, err := f.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 204 || resp.Header.Get("Access-Control-Allow-Origin") != testSite || resp.Header.Get("Access-Control-Allow-Private-Network") != "true" {
		t.Fatal("invalid preflight")
	}
	req.Host = "example.com"
	resp, err = f.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 403 {
		t.Fatal("unexpected host allowed")
	}
	f.origin = testSite + ".evil.test"
	f.post("pair", pairInput(), "", 403)
	f.origin = testSite
	f.post("pair?param=1", pairInput(), "", 404)
	f.post("call", pairInput(), "", 404)
	old := pairInput()
	old["schema"] = "other"
	f.post("pair", old, "", 409)
	f.post("pair", map[string]any{"junk": strings.Repeat("z", 2048)}, "", 400)
	codes := make(map[string]bool)
	for i := 0; i < 8; i++ {
		input := pairInput()
		if i == 0 {
			delete(input, "codeDigits")
		}
		pair := f.post("pair", input, "", 200)
		code := pair["code"].(string)
		if codes[code] || (i == 0 && len(code) != 6) || (i > 0 && len(code) != 3) {
			t.Fatal("expected distinct numbers with legacy support")
		}
		codes[code] = true
	}
	f.post("pair", pairInput(), "", 429)
}

func TestHostSuggestionDoesNotGrantAccess(t *testing.T) {
	f := startFixture(t, t.TempDir())
	for _, name := range []string{connectionStatus, "connect_to_pliant"} {
		if f.call(t.Context(), "codex-one", name, json.RawMessage(`{"selectSessionId":"default"}`))["ok"] != false {
			t.Fatal("unexpected session selection")
		}
	}
	if f.Snapshot()["requester"] != nil {
		t.Fatal("invalid status request suggested a chat")
	}
	result := f.callTool("codex-one", connectionStatus)
	if result["value"].(map[string]any)["state"] != "approval_required" {
		t.Fatal(result)
	}
	key := f.Snapshot()["requester"].(map[string]any)["key"].(string)
	ticket := f.post("pair", pairInput(), "", 200)["ticket"].(string)
	editor := f.Snapshot()["editors"].([]map[string]any)[0]["id"].(string)
	if f.Approve("codex-two", editor, key, false) == nil {
		t.Fatal("accepted wrong chat")
	}
	f.callTool("codex-two", "scene_summary")
	if f.Snapshot()["requester"].(map[string]any)["ambiguous"] != true || f.Approve("codex-one", editor, key, false) == nil {
		t.Fatal("accepted stale chat suggestion")
	}
	f.origin = f.URL()
	f.post("pair/status", map[string]any{}, ticket, 403)
	f.origin = testSite
	f.post("pair/cancel", map[string]any{}, ticket, 200)
	if f.Snapshot()["requester"] != nil {
		t.Fatal("requester outlived editor")
	}
}

func TestHostOfflineSession(t *testing.T) {
	f := startFixture(t, t.TempDir())
	f.origin = f.URL()
	token, _ := f.pair(false)
	tab := map[string]any{"projectId": "case", "client": "first", "editing": true}
	f.post("approve", tab, token, 403)
	tab["editing"] = false
	f.post("approve", tab, token, 200)
	f.post("poll", map[string]any{"projectId": "case", "client": "other"}, token, 403)
	f.origin = testSite
	f.post("poll", tab, token, 403)
	f.origin = f.URL()
	status := f.callTool("codex-one", connectionStatus)["value"].(map[string]any)
	if status["state"] != "read_only" || status["origin"] != f.URL() || status["connectionName"] != "Codex 1" {
		t.Fatal(status)
	}
	if f.callTool("codex-two", "scene_summary")["ok"] != false {
		t.Fatal("unselected assistant had access")
	}
	done := make(chan map[string]any, 1)
	go func() { done <- f.callTool("codex-one", "scene_summary") }()
	var job map[string]any
	for range 200 {
		job, _ = f.post("poll", tab, token, 200)["job"].(map[string]any)
		if job != nil {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	if job["name"] != "scene_summary" || !f.Busy() {
		t.Fatal("missing job")
	}
	tab["id"] = job["id"]
	tab["result"] = map[string]any{"ok": true, "value": map[string]any{"width": 80}}
	f.post("result", tab, token, 200)
	select {
	case result := <-done:
		if result["value"].(map[string]any)["width"] != float64(80) {
			t.Fatal(result)
		}
	case <-time.After(time.Second):
		t.Fatal("job did not resolve")
	}
	for _, mode := range []string{"review", "direct", "read-only"} {
		tab["mode"] = mode
		tab["editing"] = mode != "read-only"
		f.post("permission", tab, token, 200)
		if f.callTool("codex-one", connectionStatus)["value"].(map[string]any)["mode"] != mode {
			t.Fatal("wrong editing mode")
		}
	}
	tab["projectId"] = "other"
	f.post("poll", tab, token, 403)
	if f.Snapshot()["active"] != nil {
		t.Fatal("project switch retained grant")
	}
}

func TestHostDisconnect(t *testing.T) {
	for _, mode := range []string{"wait", "cancel"} {
		t.Run(mode, func(t *testing.T) {
			f := startFixture(t, t.TempDir())
			token, _ := f.pair(false)
			tab := map[string]any{"projectId": "case", "client": "tab", "editing": false}
			f.post("approve", tab, token, 200)
			done := make(chan error, 1)
			go func() { done <- f.Disconnect(mode == "cancel") }()
			for range 200 {
				if f.Snapshot()["switching"] == true {
					break
				}
				time.Sleep(5 * time.Millisecond)
			}
			if f.post("poll", tab, token, 200)["stopping"] != mode {
				t.Fatal("expected a stop request")
			}
			f.post("permission", tab, token, 403)
			f.post("revoke", tab, token, 200)
			select {
			case err := <-done:
				if err != nil {
					t.Fatal(err)
				}
			case <-time.After(time.Second):
				t.Fatal("disconnect hung")
			}
			f.post("poll", tab, token, 403)
		})
	}
}

func TestHostReloadsRememberedBrowser(t *testing.T) {
	dir := t.TempDir()
	f := startFixture(t, dir)
	token, key := f.pair(true)
	f.post("revoke", map[string]any{}, token, 200)
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(dir, "codex-browser.json"))
	if err != nil || bytes.Contains(data, []byte(key)) {
		t.Fatal("expected a digest only")
	}
	next := startFixture(t, dir)
	if next.Snapshot()["rememberedCodex"] != true {
		t.Fatal("pairing lost")
	}
	tab := map[string]any{"tabId": hostUUID(), "projectId": "case-two"}
	next.origin = next.URL()
	next.post("codex/ready", tab, key, 403)
	next.origin = testSite
	next.post("codex/ready", tab, token, 403)
	next.callTool("codex-two", connectionStatus)
	if next.post("codex/ready", tab, key, 200)["offer"] != nil {
		t.Fatal("passive status offered access")
	}
	done := make(chan map[string]any, 1)
	go func() { done <- next.callTool("codex-two", "connect_to_pliant") }()
	var offer any
	for range 100 {
		offer = next.post("codex/ready", tab, key, 200)["offer"]
		if offer != nil {
			break
		}
		time.Sleep(30 * time.Millisecond)
	}
	if offer == nil {
		t.Fatal("missing invitation")
	}
	tab["offer"], tab["project"], tab["protocol"], tab["schema"] = offer, "Next case", 1, "current"
	fresh := next.post("codex/connect", tab, key, 200)["token"].(string)
	next.post("codex/connect", tab, key, 403)
	if fresh == token || fresh == key {
		t.Fatal("expected a new grant")
	}
	tab["client"], tab["editing"] = "second", false
	next.post("approve", tab, fresh, 200)
	if state := next.callTool("codex-two", connectionStatus)["value"].(map[string]any)["state"]; state != "approval_required" {
		t.Fatal("tool access granted before first poll")
	}
	next.post("poll", tab, fresh, 200)
	select {
	case result := <-done:
		if result["value"].(map[string]any)["state"] != "read_only" {
			t.Fatal(result)
		}
	case <-time.After(time.Second):
		t.Fatal("remembered session hung")
	}
	if err := next.ForgetCodex(); err != nil {
		t.Fatal(err)
	}
	next.post("codex/ready", tab, key, 403)
	next.post("poll", tab, fresh, 200)
	next.detach("codex-two")
	next.post("poll", tab, fresh, 403)
}

func TestHostCompetingChatsCancelInvitation(t *testing.T) {
	f := startFixture(t, t.TempDir())
	token, key := f.pair(true)
	f.post("revoke", map[string]any{}, token, 200)
	done := make(chan map[string]any, 1)
	go func() { done <- f.callTool("codex-one", "connect_to_pliant") }()
	for range 200 {
		if f.Snapshot()["requester"] != nil {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	if f.Snapshot()["requester"] == nil {
		t.Fatal("no invitation started")
	}
	other := f.callTool("codex-two", "connect_to_pliant")
	if other["value"].(map[string]any)["state"] != "approval_required" {
		t.Fatal("competing chat gained access")
	}
	select {
	case result := <-done:
		if result["value"].(map[string]any)["state"] != "approval_required" {
			t.Fatal("first chat gained access despite conflict")
		}
	case <-time.After(time.Second):
		t.Fatal("invitation was not cancelled")
	}
	if f.Snapshot()["requester"].(map[string]any)["ambiguous"] != true {
		t.Fatal("ambiguous chats should require manual selection")
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	status, _ := f.dispatch("/codex/ready", testSite, "Bearer "+key, nil, nil, nil)
	if status != 503 {
		t.Fatal("shutdown must not make a paired website forget its key")
	}
}

func TestHostExpiresSelectionAndGrant(t *testing.T) {
	f := startFixture(t, t.TempDir())
	f.callTool("codex-one", connectionStatus)
	key := f.Snapshot()["requester"].(map[string]any)["key"].(string)
	ticket := f.post("pair", pairInput(), "", 200)["ticket"].(string)
	editor := f.Snapshot()["editors"].([]map[string]any)[0]["id"].(string)
	f.mu.Lock()
	f.requester.until = time.Now()
	f.mu.Unlock()
	if f.Approve("codex-one", editor, key, false) == nil {
		t.Fatal("accepted an expired chat selection")
	}
	if err := f.Approve("codex-one", editor, "", false); err != nil {
		t.Fatal(err)
	}
	f.mu.Lock()
	f.active.until = time.Now()
	f.mu.Unlock()
	f.post("pair/status", map[string]any{}, ticket, 403)
	if f.Snapshot()["active"] != nil {
		t.Fatal("accepted an expired grant")
	}
}

func TestInvitationCancelledOnChange(t *testing.T) {
	for _, conflict := range []string{"tab", "project", "leave", "cancel"} {
		t.Run(conflict, func(t *testing.T) {
			p := loadPairing(t.TempDir(), testSite)
			if _, err := p.remember(); err != nil {
				t.Fatal(err)
			}
			p.ready("tab", "case")
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			req := p.start(ctx, "codex")
			req.after = time.Now().Add(-time.Second)
			offer := p.ready("tab", "case")["offer"].(string)
			switch conflict {
			case "tab":
				p.ready("other", "case")
			case "project":
				p.ready("tab", "other")
			case "leave":
				p.leave("tab")
			case "cancel":
				cancel()
			}
			if p.claim("tab", "case", offer) != nil {
				t.Fatal("stale offer accepted")
			}
		})
	}
}
