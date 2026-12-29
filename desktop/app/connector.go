package main

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"

	"pliantsculpt.com/connector/host"
)

// Set by stage.mjs from the same version and schema as the editor and stdio helper.
var version, fingerprint string

const web = "https://pliantsculpt.com/"

type Connector struct {
	host   *host.Host
	helper string
	ready  chan struct{}
	open   func(string)
	copy   func(string) error
	save   func() (string, error)
}

func (c *Connector) start(change func()) error {
	c.ready = make(chan struct{})
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	dir := filepath.Dir(exe)
	resources := filepath.Join(dir, "resources")
	if runtime.GOOS == "darwin" {
		if strings.Contains(exe, "/AppTranslocation/") || strings.HasPrefix(exe, "/Volumes/") {
			return errors.New("Drag Pliant Connector to Applications, then open it from there.")
		}
		resources = filepath.Join(dir, "..", "Resources")
	}
	c.helper = filepath.Join(resources, "pliant-mcp")
	if runtime.GOOS == "windows" {
		c.helper = filepath.Join(dir, "pliant-mcp.exe")
	}
	for _, path := range []string{c.helper, filepath.Join(resources, "editor", "index.html")} {
		if info, err := os.Stat(path); err != nil || !info.Mode().IsRegular() {
			return errors.New("The offline editor or assistant helper is missing. Reinstall Pliant Connector.")
		}
	}
	c.host, err = host.Start(host.Config{Dir: filepath.Join(home, ".pliant-connector"), Editor: filepath.Join(resources, "editor"), Version: version, Fingerprint: fingerprint, Port: 43126, OnChange: change})
	if errors.Is(err, syscall.EADDRINUSE) {
		return errors.New("The editor address is already in use. Close the other Connector and reopen the app. Your projects are still stored at the original address.")
	}
	return err
}

func (c *Connector) Read() (map[string]any, error) {
	if c.host == nil {
		return nil, errors.New("Pliant Connector could not start.")
	}
	data := c.host.Snapshot()
	data["helper"] = c.helper
	data["version"] = version
	return data, nil
}

func (c *Connector) Open(editor string) error {
	<-c.ready
	if c.host == nil {
		return errors.New("Connector is unavailable.")
	}
	switch editor {
	case "local":
		c.open(c.host.URL())
	case "web":
		c.open(web)
	default:
		return errors.New("Choose an editor.")
	}
	return nil
}

func (c *Connector) Copy(field, label string) error {
	<-c.ready
	config, err := host.ClientConfig(c.helper, label)
	if err != nil {
		return err
	}
	switch field {
	case "command":
		return c.copy(c.helper)
	case "argument":
		return c.copy(label)
	case "config":
		return c.copy(config)
	case "approval":
		if label == "Codex" {
			return c.copy(host.ApprovalLine)
		}
	}
	return errors.New("Unknown field.")
}

func (c *Connector) SetupCodex() (bool, error) { return host.SetupCodex(c.helper) }
func (c *Connector) Approve(assistant, editor, key string, remember bool) error {
	return c.host.Approve(assistant, editor, key, remember)
}
func (c *Connector) Disconnect(cancel bool) error { return c.host.Disconnect(cancel) }
func (c *Connector) ForgetCodex() error           { return c.host.ForgetCodex() }
func (c *Connector) Reject(id string) error       { return c.host.Reject(id) }

func (c *Connector) Extension() (bool, error) {
	<-c.ready
	path, err := c.save()
	if path == "" || err != nil {
		return false, err
	}
	platform := runtime.GOOS
	if platform == "windows" {
		platform = "win32"
	}
	return saveExtension(path, c.helper, platform, version)
}
