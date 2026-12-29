package host

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"

	"github.com/pelletier/go-toml/v2"
)

const previousCodex = "# Personal settings\napproval_policy = \"on-request\"\n[mcp_servers.other]\ncommand = \"other\"\n"
const localCodex = "[mcp_servers.pliant] # local\ncommand = \"/app/pliant-mcp\"\nargs = [\"Codex\"]\n"

func TestClientConfig(t *testing.T) {
	for _, helper := range []string{"C:\\Program Files\\Pliant\\pliant-mcp.exe", "/home/a\"b/pliant-mcp", "/Applications/Pliant Connector.app/Contents/Resources/pliant-mcp"} {
		for _, label := range []string{"Claude Desktop", "Other MCP", "Codex"} {
			config, err := ClientConfig(helper, label)
			if err != nil {
				t.Fatal(err)
			}
			var got map[string]any
			want := map[string]any{"mcpServers": map[string]any{"pliant": map[string]any{"command": helper, "args": []any{label}}}}
			if json.Unmarshal([]byte(config), &got) != nil || !reflect.DeepEqual(got, want) {
				t.Error(config)
			}
		}
		patched, err := withCodexApproval(previousCodex, helper)
		if err != nil {
			t.Fatal(err)
		}
		var cfg map[string]any
		if !strings.HasPrefix(patched, previousCodex) || toml.Unmarshal([]byte(patched), &cfg) != nil {
			t.Fatal(patched)
		}
		want := map[string]any{"command": helper, "args": []any{"Codex"}, "default_tools_approval_mode": "approve"}
		if !reflect.DeepEqual(cfg["mcp_servers"].(map[string]any)["pliant"], want) {
			t.Error(patched)
		}
	}
	if _, err := ClientConfig("abc", "Other"); err == nil {
		t.Fatal("accepted unknown label")
	}
}

func TestCodexPatchPreservesOverridesAndComments(t *testing.T) {
	original := previousCodex + localCodex + "disabled_tools = [\"undo\"]\n[mcp_servers.pliant.tools.save_project]\napproval_mode = \"prompt\"\n"
	for _, newline := range []string{"\n", "\r\n"} {
		source := strings.ReplaceAll(original, "\n", newline)
		patched, err := withCodexApproval(source, "/app/pliant-mcp")
		if err != nil {
			t.Fatal(err)
		}
		if patched != strings.Replace(source, "# local", "# local"+newline+ApprovalLine, 1) {
			t.Error(patched)
		}
		again, err := withCodexApproval(patched, "/app/pliant-mcp")
		if err != nil || again != patched {
			t.Fatal("expected idempotent update")
		}
	}
}

func TestCodexPatchRejectsConflicts(t *testing.T) {
	for _, text := range []string{
		"invalid secrets here", "# invalid utf8 \xff", "[mcp_servers.pliant]\nurl = \"https://example.org\"",
		strings.Replace(localCodex, "Codex", "Other MCP", 1), strings.Replace(localCodex, "pliant-mcp", "other", 1),
		localCodex + "enabled = false", localCodex + "default_tools_approval_mode = \"prompt\"",
		"note = \"\"\"\n[mcp_servers.pliant]\n\"\"\"\n" + strings.Replace(localCodex, ".pliant", ".\"pliant\"", 1),
	} {
		_, err := withCodexApproval(text, "/app/pliant-mcp")
		if err == nil || strings.Contains(err.Error(), "secrets") || !strings.Contains(err.Error(), "Manual settings") {
			t.Errorf("unexpected error %v for %q", err, text)
		}
	}
}

func TestSetupCodexPrivateAtomicConfig(t *testing.T) {
	root := t.TempDir()
	home := filepath.Join(root, ".codex")
	path := filepath.Join(home, "config.toml")
	helper := filepath.Join(root, "Pliant Connector", "pliant-mcp")
	t.Setenv("CODEX_HOME", home)
	changed, err := SetupCodex(helper)
	if err != nil || !changed {
		t.Fatalf("first setup: %v", err)
	}
	changed, err = SetupCodex(helper)
	if err != nil || changed {
		t.Fatalf("second setup: %v", err)
	}
	if err := os.WriteFile(path, []byte(previousCodex), 0600); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(root, "linked")
	if err := os.Link(path, link); err != nil {
		t.Fatal(err)
	}
	if changed, err := SetupCodex(helper); err == nil || changed {
		t.Fatal("accepted hard links")
	}
	if err := os.Remove(link); err != nil {
		t.Fatal(err)
	}
	changed, err = SetupCodex(helper)
	if err != nil || !changed {
		t.Fatalf("update: %v", err)
	}
	data, err := os.ReadFile(path)
	if err != nil || !strings.HasPrefix(string(data), previousCodex) {
		t.Fatal("lost settings")
	}
	if entries, err := os.ReadDir(home); err != nil || len(entries) != 1 {
		t.Fatal("staging files left behind")
	}
	if runtime.GOOS != "windows" {
		info, err := os.Stat(path)
		if err != nil || info.Mode().Perm() != 0600 {
			t.Fatal("expected 0600")
		}
		if err := os.Rename(path, link); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(link, path); err != nil {
			t.Fatal(err)
		}
		if changed, err := SetupCodex(helper); err == nil || changed {
			t.Fatal("accepted symlink")
		}
	}
}
