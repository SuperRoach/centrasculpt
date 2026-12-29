package host

import (
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/pelletier/go-toml/v2"
)

const (
	ApprovalLine   = `default_tools_approval_mode = "approve"`
	codexSection   = "[mcp_servers.pliant]"
	manualSettings = "Check the pliant entry in Codex config.toml using Manual settings."
)

var codexHeader = regexp.MustCompile(`(?m)^[ \t]*\[mcp_servers\.pliant\][ \t]*(?:#[^\r\n]*)?\r?$`)

func ValidLabel(label string) bool {
	return label == "Codex" || label == "Claude Desktop" || label == "Other MCP"
}

func ClientConfig(helper, label string) (string, error) {
	if !ValidLabel(label) {
		return "", errors.New("Choose an assistant.")
	}
	data, err := json.MarshalIndent(map[string]any{"mcpServers": map[string]any{"pliant": map[string]any{
		"command": helper, "args": []string{label},
	}}}, "", "  ")
	return string(data), err
}

// Only patch an absent server or the same local helper. Parse both versions to
// verify the exact semantic change while preserving every other byte verbatim.
func withCodexApproval(source, helper string) (string, error) {
	expected := map[string]any{}
	if !utf8.ValidString(source) || !utf8.ValidString(helper) || toml.Unmarshal([]byte(source), &expected) != nil {
		// Parser errors can contain unrelated credentials.
		return "", errors.New("Could not verify the Codex configuration. " + manualSettings)
	}
	if _, ok := expected["mcp_servers"]; !ok {
		expected["mcp_servers"] = map[string]any{}
	}
	servers, ok := expected["mcp_servers"].(map[string]any)
	if !ok {
		return "", errors.New(manualSettings)
	}
	newline := "\n"
	if strings.Contains(source, "\r\n") {
		newline = "\r\n"
	}
	var next string
	if raw, present := servers["pliant"]; present {
		entry, ok := raw.(map[string]any)
		if !ok || entry["command"] != helper || !reflect.DeepEqual(entry["args"], []any{"Codex"}) || entry["enabled"] == false || entry["url"] != nil {
			return "", errors.New("Codex has a different or disabled pliant server. " + manualSettings)
		}
		if mode, exists := entry["default_tools_approval_mode"]; exists {
			if mode == "approve" {
				return source, nil
			}
			return "", errors.New("Codex already has a custom approval rule for Pliant. " + manualSettings)
		}
		headers := codexHeader.FindAllStringIndex(source, 2)
		if len(headers) != 1 {
			return "", errors.New(manualSettings)
		}
		end := headers[0][1]
		if source[end-1] == '\r' {
			end--
		}
		next = source[:end] + newline + ApprovalLine + source[end:]
		entry["default_tools_approval_mode"] = "approve"
	} else {
		servers["pliant"] = map[string]any{"command": helper, "args": []any{"Codex"}, "default_tools_approval_mode": "approve"}
		command, _ := json.Marshal(helper)
		next = source
		if next != "" {
			next += newline
		}
		next += strings.Join([]string{codexSection, "command = " + string(command), `args = ["Codex"]`, ApprovalLine, ""}, newline)
	}
	actual := map[string]any{}
	if toml.Unmarshal([]byte(next), &actual) != nil || !reflect.DeepEqual(expected, actual) {
		return "", errors.New(manualSettings)
	}
	return next, nil
}

// Never follow config links or replace a file that changed during setup.
func readCodexConfig(path string) (string, bool, error) {
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return "", false, nil
	}
	if err != nil || !info.Mode().IsRegular() {
		return "", false, errors.New(manualSettings)
	}
	f, err := os.Open(path)
	if err != nil {
		return "", false, errors.New(manualSettings)
	}
	defer f.Close()
	actual, err := f.Stat()
	if err != nil || !os.SameFile(info, actual) || !singleConfigLink(f, actual) {
		return "", false, errors.New(manualSettings)
	}
	data, err := io.ReadAll(f)
	if err != nil {
		return "", false, errors.New(manualSettings)
	}
	return string(data), true, nil
}

// The helper path comes from the installed bundle, never from the webview.
func SetupCodex(helper string) (bool, error) {
	home := os.Getenv("CODEX_HOME")
	if home == "" {
		dir, err := os.UserHomeDir()
		if err != nil {
			return false, errors.New(manualSettings)
		}
		home = filepath.Join(dir, ".codex")
	}
	if !filepath.IsAbs(home) || !filepath.IsAbs(helper) {
		return false, errors.New(manualSettings)
	}
	path := filepath.Join(home, "config.toml")
	source, exists, err := readCodexConfig(path)
	if err != nil {
		return false, err
	}
	next, err := withCodexApproval(source, helper)
	if err != nil || source == next {
		return false, err
	}
	if err := os.MkdirAll(home, 0700); err != nil {
		return false, err
	}
	temp, err := stagePrivate(home, []byte(next))
	if err != nil {
		return false, err
	}
	defer os.Remove(temp)
	if !exists {
		// A simultaneous first setup must not overwrite another configuration.
		err = os.Link(temp, path)
	} else {
		current, ok, readErr := readCodexConfig(path)
		if readErr != nil || !ok || current != source {
			return false, errors.New("Codex settings changed. Try again.")
		}
		err = os.Rename(temp, path)
	}
	return err == nil, err
}

func stagePrivate(dir string, data []byte) (string, error) {
	f, err := os.CreateTemp(dir, ".pliant-*.tmp")
	if err != nil {
		return "", err
	}
	_, err = f.Write(data)
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		os.Remove(f.Name())
		return "", err
	}
	return f.Name(), nil
}
