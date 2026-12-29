//go:build unix

package host

import (
	"os"
	"syscall"
)

func singleConfigLink(_ *os.File, info os.FileInfo) bool {
	return info.Sys().(*syscall.Stat_t).Nlink == 1
}
