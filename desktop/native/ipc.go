package main

import (
	"bufio"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net"
	"os"
	"path/filepath"
	"sync"
	"time"
)

var (
	errOffline      = errors.New("Open Pliant Connector, then select this assistant and approve the editor.")
	errDisconnected = errors.New("Disconnected. Check the project before retrying.")
)

// One authenticated local stream per assistant process. Discovery works even
// when Connector is closed. Never carry a request over to another connection.
type link struct {
	cancel      context.CancelFunc
	done, first chan struct{}
	mu          sync.Mutex
	conn        net.Conn
	lastErr     error
	serial      int
	pending     map[int]chan json.RawMessage
}

func newLink(label, fingerprint string) *link {
	return startLink(label, fingerprint, openConnector)
}

func startLink(label, fingerprint string, open func(context.Context) (net.Conn, string, error)) *link {
	ctx, cancel := context.WithCancel(context.Background())
	l := &link{cancel: cancel, done: make(chan struct{}), first: make(chan struct{}), pending: make(map[int]chan json.RawMessage)}
	// Give calls immediately after MCP initialization a chance to complete
	// the initial handshake, even if the client already has a tool catalog.
	initialized := sync.OnceFunc(func() { close(l.first) })
	go func() {
		defer close(l.done)
		for {
			conn, key, err := open(ctx)
			if err == nil {
				err = l.session(ctx, conn, key, label, fingerprint, initialized)
			}
			l.mu.Lock()
			l.conn, l.lastErr = nil, err
			for id, reply := range l.pending {
				delete(l.pending, id)
				close(reply)
			}
			l.mu.Unlock()
			initialized()
			select {
			case <-ctx.Done():
				return
			case <-time.After(1500 * time.Millisecond):
			}
		}
	}()
	return l
}

func (l *link) close() {
	l.cancel()
	<-l.done
}

func openConnector(ctx context.Context) (net.Conn, string, error) {
	home, err := os.UserHomeDir()
	if err != nil || !filepath.IsAbs(home) {
		return nil, "", errOffline
	}
	path := filepath.Join(home, ".pliant-connector", "active.json")
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > 4096 {
		return nil, "", errOffline
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, "", errOffline
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, 4097))
	var locator struct{ Endpoint, Key string }
	if err != nil || len(data) > 4096 || json.Unmarshal(data, &locator) != nil || len(locator.Key) != 64 {
		return nil, "", errOffline
	}
	if _, err := hex.DecodeString(locator.Key); err != nil {
		return nil, "", errOffline
	}
	timeout, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	conn, err := dialLocal(timeout, locator.Endpoint)
	if err != nil {
		return nil, "", errOffline
	}
	return conn, locator.Key, nil
}

func (l *link) session(ctx context.Context, conn net.Conn, key, label, fingerprint string, initialized func()) error {
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	hello := map[string]any{"key": key, "label": label, "schema": fingerprint, "protocol": 1}
	if conn.SetDeadline(time.Now().Add(5*time.Second)) != nil || json.NewEncoder(conn).Encode(hello) != nil {
		return errOffline
	}
	reader := bufio.NewScanner(conn)
	reader.Buffer(nil, 1_100_001)
	var ack struct {
		Ready bool
		Error string
	}
	if !reader.Scan() || json.Unmarshal(reader.Bytes(), &ack) != nil {
		return errOffline
	}
	if ack.Error != "" {
		return errors.New("Update Pliant Connector and restart the assistant. Reinstall the Claude extension if used.")
	}
	if !ack.Ready || conn.SetDeadline(time.Time{}) != nil {
		return errOffline
	}
	l.mu.Lock()
	l.conn = conn
	l.mu.Unlock()
	initialized()
	for reader.Scan() {
		var msg struct {
			ID     int
			Result json.RawMessage
		}
		if json.Unmarshal(reader.Bytes(), &msg) != nil || msg.ID <= 0 || len(msg.Result) == 0 {
			break
		}
		l.mu.Lock()
		if reply := l.pending[msg.ID]; reply != nil {
			delete(l.pending, msg.ID)
			reply <- msg.Result
		}
		l.mu.Unlock()
	}
	return errDisconnected
}

// Serialize full lines, including cancellations, while holding l.mu. Close
// on a partial write, since a subsequent line would corrupt that request.
func (l *link) write(data []byte) error {
	if l.conn.SetWriteDeadline(time.Now().Add(time.Second)) == nil {
		if n, err := l.conn.Write(append(data, '\n')); err == nil && n == len(data)+1 {
			return nil
		}
	}
	l.conn.Close()
	return errDisconnected
}

func (l *link) send(ctx context.Context, name string, args json.RawMessage, reply chan json.RawMessage) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.conn == nil {
		return 0, l.lastErr
	}
	if len(l.pending) >= 8 {
		return 0, errors.New("Pliant is busy. Wait for a request to finish.")
	}
	l.serial++
	frame, err := json.Marshal(map[string]any{"id": l.serial, "name": name, "args": args})
	if err != nil || len(frame) > 65536 {
		return 0, errors.New("Invalid request or request exceeds 64 KiB.")
	}
	if ctx.Err() != nil {
		return 0, errors.New("Request cancelled.")
	}
	if err := l.write(frame); err != nil {
		return 0, err
	}
	l.pending[l.serial] = reply
	return l.serial, nil
}

func (l *link) call(ctx context.Context, name string, args json.RawMessage) (json.RawMessage, error) {
	ctx, cancel := context.WithTimeout(ctx, 16*time.Second)
	defer cancel()
	select {
	case <-l.first:
	case <-ctx.Done():
		return nil, errors.New("Request cancelled.")
	}
	reply := make(chan json.RawMessage, 1)
	id, err := l.send(ctx, name, args, reply)
	if err != nil {
		return nil, err
	}
	select {
	case result, ok := <-reply:
		if !ok {
			return nil, errDisconnected
		}
		return result, nil
	case <-ctx.Done():
		l.mu.Lock()
		if l.pending[id] != nil {
			delete(l.pending, id)
			frame, _ := json.Marshal(map[string]any{"id": id, "cancel": true})
			l.write(frame)
		}
		l.mu.Unlock()
		return nil, errors.New("Request interrupted. Check the project before retrying.")
	}
}
