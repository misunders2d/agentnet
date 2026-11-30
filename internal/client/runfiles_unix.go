//go:build !windows

package client

import (
	"fmt"
	"os"
	"syscall"
)

// openOutFlags open an outbox file without following a link or waiting on
// a FIFO swapped in after it was listed.
const openOutFlags = os.O_RDONLY | syscall.O_NOFOLLOW | syscall.O_NONBLOCK

func outLink(info os.FileInfo) bool { return info.Mode()&os.ModeSymlink != 0 }

func outFileProblem(_ *os.File, info os.FileInfo, name string) string {
	st, ok := info.Sys().(*syscall.Stat_t)
	switch {
	case !ok:
		return fmt.Sprintf("%q could not be checked", name)
	case st.Nlink != 1:
		return fmt.Sprintf("%q has more than one link", name)
	case int(st.Uid) != os.Getuid():
		return fmt.Sprintf("%q is not owned by this account", name)
	}
	return ""
}
