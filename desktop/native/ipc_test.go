package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"strings"
	"testing"
	"time"
)

func TestIPCHandshakeAndCancellation(t *testing.T) {
	client, host := net.Pipe()
	defer host.Close()
	host.SetDeadline(time.Now().Add(5 * time.Second))
	l := startLink("Codex", "catalog", func(context.Context) (net.Conn, string, error) {
		return client, "secret", nil
	})
	defer l.close()

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	ended := make(chan error, 1)
	go func() {
		_, err := l.call(ctx, "connect_to_pliant", json.RawMessage("{}"))
		ended <- err
	}()
	decoder := json.NewDecoder(bufio.NewReader(host))
	var hello struct {
		Key, Label, Schema string
		Protocol           int
	}
	if err := decoder.Decode(&hello); err != nil || hello.Key != "secret" || hello.Label != "Codex" || hello.Schema != "catalog" || hello.Protocol != 1 {
		t.Fatal("Unexpected registration", hello, err)
	}
	fmt.Fprintln(host, `{"ready":true}`)
	var call, stop struct {
		ID     int
		Name   string
		Cancel bool
	}
	if err := decoder.Decode(&call); err != nil || call.Name != "connect_to_pliant" || call.ID == 0 {
		t.Fatal("Missing initial call", call, err)
	}
	cancel()
	if err := decoder.Decode(&stop); err != nil || stop.ID != call.ID || !stop.Cancel || <-ended == nil {
		t.Fatal("Expected a cancellation for the initial request", stop, err)
	}
	large := json.RawMessage(`{"name":"` + strings.Repeat("a", 65536) + `"}`)
	if _, err := l.call(t.Context(), "test", large); err == nil || !strings.Contains(err.Error(), "64 KiB") {
		t.Fatal("Oversized request was not rejected locally", err)
	}
	go func() {
		result, err := l.call(t.Context(), "get_connection_status", json.RawMessage("{}"))
		if err == nil && string(result) != `{"ok":true}` {
			err = errors.New("Mismatched response")
		}
		ended <- err
	}()
	var next struct{ ID int }
	if err := decoder.Decode(&next); err != nil || next.ID == call.ID {
		t.Fatal("Expected a fresh request", next, err)
	}
	// Late replies cannot satisfy the next call.
	fmt.Fprintf(host, "{\"id\":%d,\"result\":{\"ok\":false}}\n", call.ID)
	fmt.Fprintf(host, "{\"id\":%d,\"result\":{\"ok\":true}}\n", next.ID)
	if err := <-ended; err != nil {
		t.Fatal(err)
	}
}

func TestIPCDisconnectDoesNotReplay(t *testing.T) {
	first, host := net.Pipe()
	defer host.Close()
	host.SetDeadline(time.Now().Add(5 * time.Second))
	second, restarted := net.Pipe()
	defer second.Close()
	defer restarted.Close()
	restarted.SetDeadline(time.Now().Add(7 * time.Second))
	l := startLink("Other MCP", "catalog", func(context.Context) (net.Conn, string, error) {
		conn := first
		first = second
		return conn, "secret", nil
	})
	defer l.close()
	attach := func(conn net.Conn) *json.Decoder {
		d := json.NewDecoder(bufio.NewReader(conn))
		var hello struct{ Label string }
		if err := d.Decode(&hello); err != nil || hello.Label != "Other MCP" {
			t.Fatal("Missing attachment", hello, err)
		}
		fmt.Fprintln(conn, `{"ready":true}`)
		return d
	}
	d := attach(host)
	ended := make(chan error, 1)
	go func() {
		_, err := l.call(t.Context(), "undo", json.RawMessage("{}"))
		ended <- err
	}()
	var call struct{ Name string }
	if err := d.Decode(&call); err != nil || call.Name != "undo" {
		t.Fatal("Missing request", call, err)
	}
	host.Close()
	if err := <-ended; !errors.Is(err, errDisconnected) {
		t.Fatal("Pending call did not stop", err)
	}
	d = attach(restarted)
	restarted.SetReadDeadline(time.Now().Add(100 * time.Millisecond))
	var timeout net.Error
	if err := d.Decode(&call); !errors.As(err, &timeout) || !timeout.Timeout() {
		t.Fatal("A reconnect must not replay the edit", err)
	}
}
