//go:build unix

package host

import (
	"net"
	"os"
	"path/filepath"
)

func listenIPC() (net.Listener, string, func(), error) {
	// macOS limits the length of a Unix socket path. Keep the directory
	// private even when a custom, long TMPDIR requires the /tmp fallback.
	base := os.TempDir()
	if !filepath.IsAbs(base) || len(base) > 80 {
		base = "/tmp"
	}
	folder, err := os.MkdirTemp(base, "pliant-")
	if err != nil {
		return nil, "", nil, err
	}
	cleanup := func() { os.Remove(folder) }
	endpoint := filepath.Join(folder, "mcp")
	listener, err := net.Listen("unix", endpoint)
	if err != nil {
		cleanup()
		return nil, "", nil, err
	}
	return listener, endpoint, cleanup, nil
}
