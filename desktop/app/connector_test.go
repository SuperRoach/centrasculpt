package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"testing"
)

func TestExtensionIncludesOnlyInstalledHelper(t *testing.T) {
	for _, platform := range []string{"darwin", "win32", "linux"} {
		name := "pliant-mcp"
		if platform == "win32" {
			name += ".exe"
		}
		src := filepath.Join(t.TempDir(), name)
		payload := []byte{0, 1, 2, 3, 4}
		if err := os.WriteFile(src, payload, 0755); err != nil {
			t.Fatal(err)
		}
		var out bytes.Buffer
		if err := writeExtension(&out, src, platform, "1.2.3"); err != nil {
			t.Fatal(err)
		}
		archive, err := zip.NewReader(bytes.NewReader(out.Bytes()), int64(out.Len()))
		if err != nil {
			t.Fatal(err)
		}
		if len(archive.File) != 2 || archive.File[0].Name != "manifest.json" || archive.File[1].Name != "server/"+name || archive.File[1].Mode().Perm() != 0755 {
			t.Fatal("wrong archive contents or executable permissions")
		}
		manifest, err := archive.Open("manifest.json")
		if err != nil {
			t.Fatal(err)
		}
		var m struct {
			Version string
			Server  struct {
				Config struct {
					Command string
					Args    []string
				} `json:"mcp_config"`
			}
			Compatibility struct{ Platforms []string }
		}
		if err := json.NewDecoder(manifest).Decode(&m); err != nil {
			t.Fatal(err)
		}
		manifest.Close()
		cmd := m.Server.Config
		if m.Version != "1.2.3" || len(m.Compatibility.Platforms) != 1 || m.Compatibility.Platforms[0] != platform || cmd.Command != "${__dirname}/server/"+name || len(cmd.Args) != 1 || cmd.Args[0] != "Claude Desktop" {
			t.Fatalf("incorrect manifest: %+v", m)
		}
		file, err := archive.Open("server/" + name)
		if err != nil {
			t.Fatal(err)
		}
		got, err := io.ReadAll(file)
		file.Close()
		if err != nil || !bytes.Equal(got, payload) {
			t.Fatal("helper changed")
		}
	}
}

func TestCopyOnlyKnownAssistantAndField(t *testing.T) {
	var value string
	c := &Connector{helper: "installed helper", copy: func(s string) error { value = s; return nil }, ready: make(chan struct{})}
	close(c.ready)
	if c.Copy("approval", "Codex") != nil || value != `default_tools_approval_mode = "approve"` {
		t.Fatal("wrong approval text")
	}
	if c.Copy("approval", "Other MCP") == nil || c.Copy("command", "unknown") == nil || c.Copy("unknown", "Codex") == nil {
		t.Fatal("invalid copy request accepted")
	}
}
