//go:build smoketest

// Test-only stdio driver. It is never compiled into an installed app. The
// browser tests exercise the same Go methods as the embedded setup window.
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"pliantsculpt.com/connector/host"
	"sync"
)

type action struct {
	ID     int
	Method string
	Args   []any
}

func main() {
	var cfg host.Config
	if err := json.Unmarshal([]byte(os.Args[1]), &cfg); err != nil {
		panic(err)
	}
	var mu sync.Mutex
	encoder := json.NewEncoder(os.Stdout)
	c := &Connector{helper: os.Args[2]}
	ready := make(chan struct{})
	send := func(id int, value any, err error) {
		mu.Lock()
		defer mu.Unlock()
		message := ""
		if err != nil {
			message = err.Error()
		}

		if err := encoder.Encode(map[string]any{"id": id, "value": value, "error": message, "url": c.host.URL()}); err != nil {
			panic(err)
		}
	}
	cfg.OnChange = func() { <-ready; send(0, nil, nil) }
	version = cfg.Version
	var err error
	c.host, err = host.Start(cfg)
	if err != nil {
		panic(err)
	}
	defer c.host.Close()
	close(ready)
	send(0, nil, nil)
	decoder := json.NewDecoder(os.Stdin)
	for {
		var msg action
		if err := decoder.Decode(&msg); err != nil {
			return
		}
		a := msg.Args
		var result any
		var err error
		switch msg.Method {
		case "Read":
			result, err = c.Read()
		case "SetupCodex":
			result, err = c.SetupCodex()
		case "Approve":
			err = c.Approve(a[0].(string), a[1].(string), a[2].(string), a[3].(bool))
		case "Reject":
			err = c.Reject(a[0].(string))
		case "Disconnect":
			err = c.Disconnect(a[0].(bool))
		case "ForgetCodex":
			err = c.ForgetCodex()
		default:
			err = fmt.Errorf("unsupported test method %s", msg.Method)
		}
		send(msg.ID, result, err)
	}
}
