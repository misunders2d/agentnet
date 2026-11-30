//go:build windows

package client

import (
	"fmt"
	"os"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Open the entry itself if it was exchanged for a reparse point since Lstat.
const openOutFlags = os.O_RDONLY | windows.FILE_FLAG_OPEN_REPARSE_POINT

func outLink(info os.FileInfo) bool {
	data, ok := info.Sys().(*syscall.Win32FileAttributeData)
	return ok && data.FileAttributes&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0
}

func outFileProblem(f *os.File, _ os.FileInfo, name string) string {
	unchecked := fmt.Sprintf("%q could not be checked", name)
	h := windows.Handle(f.Fd())
	var data windows.ByHandleFileInformation
	if err := windows.GetFileInformationByHandle(h, &data); err != nil {
		return unchecked
	}
	if data.NumberOfLinks != 1 {
		return fmt.Sprintf("%q has more than one link", name)
	}
	sd, err := windows.GetSecurityInfo(h, windows.SE_FILE_OBJECT, windows.OWNER_SECURITY_INFORMATION)
	if err != nil {
		return unchecked
	}
	owner, _, err := sd.Owner()
	if err != nil || owner == nil {
		return unchecked
	}
	token := windows.GetCurrentProcessToken()
	user, err := token.GetTokenUser()
	if err != nil {
		return unchecked
	}
	if owner.Equals(user.User.Sid) {
		return ""
	}
	// An elevated token can create files owned by its exact default
	// owner (for example, Administrators), even in our owner-only run folder.
	var defaultOwner struct {
		sid     *windows.SID
		storage [68]byte // SECURITY_MAX_SID_SIZE
	}
	var n uint32
	if err := windows.GetTokenInformation(token, windows.TokenOwner, (*byte)(unsafe.Pointer(&defaultOwner)), uint32(unsafe.Sizeof(defaultOwner)), &n); err != nil || defaultOwner.sid == nil {
		return unchecked
	}
	if owner.Equals(defaultOwner.sid) {
		return ""
	}
	return fmt.Sprintf("%q is not owned by this account", name)
}
