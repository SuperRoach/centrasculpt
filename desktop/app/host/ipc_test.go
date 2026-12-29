package host

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestIPCLocator(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "settings")
	closeIPC, err := ServeAssistants(dir, "schema", nil, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer closeIPC()
	path := filepath.Join(dir, "active.json")
	var locator struct{ Endpoint, Key string }
	data, err := os.ReadFile(path)
	if err != nil || json.Unmarshal(data, &locator) != nil || len(locator.Key) != 64 || locator.Endpoint == "" {
		t.Fatal("missing locator")
	}
	if runtime.GOOS != "windows" {
		info, err := os.Stat(path)
		if err != nil || info.Mode().Perm() != 0600 {
			t.Fatal("locator permissions")
		}
		folder := filepath.Dir(locator.Endpoint)
		parent, err := os.Stat(folder)
		if err != nil || parent.Mode().Perm() != 0700 || !strings.HasPrefix(filepath.Base(folder), "pliant-") || filepath.Base(locator.Endpoint) != "mcp" {
			t.Fatal("socket directory")
		}
		conn, err := net.DialTimeout("unix", locator.Endpoint, time.Second)
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close()
	}
	if err := os.WriteFile(path, []byte("newer locator"), 0600); err != nil {
		t.Fatal(err)
	}
	closeIPC()
	if data, err := os.ReadFile(path); err != nil || string(data) != "newer locator" {
		t.Fatal("removed newer locator")
	}
	if runtime.GOOS != "windows" {
		if _, err := os.Stat(filepath.Dir(locator.Endpoint)); !os.IsNotExist(err) {
			t.Fatal("socket directory remains")
		}
	}
	cleanup, err := ServeAssistants(dir, "schema", nil, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	cleanup()
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("locator remains")
	}
}

func pipeSession(t *testing.T, server *assistantIPC) net.Conn {
	t.Helper()
	a, b := net.Pipe()
	finished := make(chan struct{})
	go func() {
		defer close(finished)
		server.session(t.Context(), b)
	}()
	t.Cleanup(func() {
		a.Close()
		select {
		case <-finished:
		case <-time.After(3 * time.Second):
			t.Error("session did not exit")
		}
	})
	if err := a.SetDeadline(time.Now().Add(3 * time.Second)); err != nil {
		t.Fatal(err)
	}
	return a
}

func TestIPCRequiresAuthenticatedVersionedHello(t *testing.T) {
	s := &assistantIPC{key: "secret", fingerprint: "schema", attach: func(string, string) { t.Error("unauthorized attach") }, detach: func(string) {}}
	for _, c := range []struct {
		key, label, schema string
		protocol           int
		message            bool
	}{
		{"wrong", "Codex", "schema", 1, false},
		{"secret", "Fake", "schema", 1, false},
		{"secret", "Codex", "old", 1, true},
		{"secret", "Codex", "schema", 2, true},
	} {
		conn := pipeSession(t, s)
		if err := json.NewEncoder(conn).Encode(map[string]any{"key": c.key, "label": c.label, "schema": c.schema, "protocol": c.protocol}); err != nil {
			t.Fatal(err)
		}
		data, err := io.ReadAll(conn)
		if err != nil || strings.Contains(string(data), "Update Pliant") != c.message {
			t.Fatalf("unexpected handshake %q %v", data, err)
		}
	}
}

func TestIPCRequestLifecycle(t *testing.T) {
	attached := make(chan string, 1)
	detached := make(chan string, 1)
	started := make(chan struct{}, 2)
	stopped := make(chan struct{}, 2)
	s := &assistantIPC{
		key: "secret", fingerprint: "schema",
		attach: func(id, label string) {
			if label != "Codex" {
				t.Error(label)
			}
			attached <- id
		},
		detach: func(id string) { detached <- id },
		call: func(ctx context.Context, id, name string, args json.RawMessage) map[string]any {
			if name == "hold" {
				started <- struct{}{}
				<-ctx.Done()
				stopped <- struct{}{}
			}
			return map[string]any{"caller": id, "name": name, "args": args}
		},
	}
	conn := pipeSession(t, s)
	send := func(frame any) {
		t.Helper()
		if err := json.NewEncoder(conn).Encode(frame); err != nil {
			t.Fatal(err)
		}
	}
	receive := json.NewDecoder(conn)
	send(map[string]any{"key": "secret", "label": "Codex", "schema": "schema", "protocol": 1})
	var hello struct{ Ready bool }
	if receive.Decode(&hello) != nil || !hello.Ready {
		t.Fatal("not ready")
	}
	id := <-attached
	wait := func(ch <-chan struct{}) {
		t.Helper()
		select {
		case <-ch:
		case <-time.After(2 * time.Second):
			t.Fatal("call did not start or stop")
		}
	}
	send(map[string]any{"id": 1, "name": "hold"})
	wait(started)
	send(map[string]any{"id": 1, "cancel": true})
	wait(stopped)
	send(map[string]any{"id": 2, "name": "measure", "args": map[string]int{"width": 80}})
	var reply struct {
		ID     int
		Result struct {
			Caller, Name string
			Args         map[string]int
		}
	}
	if receive.Decode(&reply) != nil || reply.ID != 2 || reply.Result.Caller != id || reply.Result.Name != "measure" || reply.Result.Args["width"] != 80 {
		t.Fatalf("reply %+v", reply)
	}
	send(map[string]any{"id": 3, "name": "hold"})
	wait(started)
	send(map[string]any{"id": 3, "name": "duplicate"})
	wait(stopped)
	select {
	case got := <-detached:
		if got != id {
			t.Fatal("wrong client detached")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("client was not detached")
	}
}
