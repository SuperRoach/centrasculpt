//go:build unix

package main

import (
	"context"
	"net"
	"os"
	"path/filepath"
	"strings"
	"syscall"
)

// The app and the MCP client can have different temporary directories.
// Require the private mkdtemp folder and socket to belong to this user.
func dialLocal(ctx context.Context, endpoint string) (net.Conn, error) {
	dir := filepath.Dir(endpoint)
	if !filepath.IsAbs(endpoint) || endpoint != filepath.Join(dir, "mcp") || !strings.HasPrefix(filepath.Base(dir), "pliant-") {
		return nil, errOffline
	}
	folder, err := os.Lstat(dir)
	if err != nil || !folder.IsDir() || folder.Mode().Perm()&0077 != 0 || folder.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid()) {
		return nil, errOffline
	}
	socket, err := os.Lstat(endpoint)
	if err != nil || socket.Mode()&os.ModeSocket == 0 || socket.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid()) {
		return nil, errOffline
	}
	return (&net.Dialer{}).DialContext(ctx, "unix", endpoint)
}
