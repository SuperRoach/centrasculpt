package host

import (
	"bufio"
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"net"
	"os"
	"path/filepath"
	"sync"
	"time"
)

type assistantIPC struct {
	key, fingerprint string
	attach           func(id, label string)
	detach           func(id string)
	call             func(context.Context, string, string, json.RawMessage) map[string]any
}

// ServeAssistants publishes a fresh local endpoint and secret only after the
// listener is ready. The secret and endpoint never go to either webview.
func ServeAssistants(dir, fingerprint string,
	attach func(id, label string), detach func(id string),
	call func(context.Context, string, string, json.RawMessage) map[string]any,
) (func(), error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	listener, endpoint, cleanup, err := listenIPC()
	if err != nil {
		return nil, err
	}
	server := assistantIPC{sessionKey(), fingerprint, attach, detach, call}
	file := filepath.Join(dir, "active.json")
	data, _ := json.Marshal(map[string]string{"endpoint": endpoint, "key": server.key})
	staging, err := stagePrivate(dir, data)
	if err == nil {
		err = os.Rename(staging, file)
		if err != nil {
			os.Remove(staging)
		}
	}
	if err != nil {
		listener.Close()
		cleanup()
		return nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	var sessions sync.WaitGroup
	sessions.Go(func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			sessions.Go(func() { server.session(ctx, conn) })
		}
	})
	return sync.OnceFunc(func() {
		cancel()
		listener.Close()
		sessions.Wait()
		cleanup()
		// An updated Connector might already have published another endpoint.
		if current, err := os.ReadFile(file); err == nil && bytes.Equal(current, data) {
			os.Remove(file)
		}
	}), nil
}

func (s *assistantIPC) session(parent context.Context, conn net.Conn) {
	defer conn.Close()
	stop := context.AfterFunc(parent, func() { conn.Close() })
	defer stop()
	var hello struct {
		Key, Label, Schema string
		Protocol           int
	}
	scanner := bufio.NewScanner(conn)
	scanner.Buffer(nil, 70001)
	if conn.SetDeadline(time.Now().Add(5*time.Second)) != nil ||
		!scanner.Scan() || json.Unmarshal(scanner.Bytes(), &hello) != nil ||
		subtle.ConstantTimeCompare([]byte(hello.Key), []byte(s.key)) != 1 || !ValidLabel(hello.Label) {
		return
	}
	wire := json.NewEncoder(conn)
	wire.SetEscapeHTML(false)
	if hello.Protocol != 1 || hello.Schema != s.fingerprint {
		wire.Encode(map[string]string{"error": "Update Pliant Connector and restart the assistant. Reinstall the Claude extension if used."})
		return
	}
	id := hostUUID()
	s.attach(id, hello.Label)
	if wire.Encode(map[string]bool{"ready": true}) != nil || conn.SetDeadline(time.Time{}) != nil {
		s.detach(id)
		return
	}

	ctx, cancel := context.WithCancel(parent)
	pending := map[int64]context.CancelFunc{}
	var mu, writer sync.Mutex
	var calls sync.WaitGroup
	defer func() {
		cancel()
		conn.Close()
		s.detach(id)
		calls.Wait()
	}()
	for scanner.Scan() {
		var msg struct {
			ID     *int64
			Name   string
			Args   json.RawMessage
			Cancel bool
		}
		if json.Unmarshal(scanner.Bytes(), &msg) != nil || msg.ID == nil ||
			*msg.ID < -9007199254740991 || *msg.ID > 9007199254740991 {
			return
		}
		n := *msg.ID
		mu.Lock()
		if msg.Cancel {
			if abort := pending[n]; abort != nil {
				abort()
			}
			mu.Unlock()
			continue
		}
		if len(pending) >= 8 || pending[n] != nil {
			mu.Unlock()
			return
		}
		request, abort := context.WithCancel(ctx)
		pending[n] = abort
		mu.Unlock()

		calls.Go(func() {
			defer abort()
			if request.Err() != nil {
				mu.Lock()
				delete(pending, n)
				mu.Unlock()
				return
			}
			result := s.call(request, id, msg.Name, msg.Args)
			writer.Lock()
			defer writer.Unlock()
			mu.Lock()
			delete(pending, n)
			mu.Unlock()
			if request.Err() != nil {
				return
			}
			if conn.SetWriteDeadline(time.Now().Add(5*time.Second)) != nil ||
				wire.Encode(map[string]any{"id": n, "result": result}) != nil {
				conn.Close()
			}
		})
	}
}
