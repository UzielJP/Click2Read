//go:build windows

package secrets

import (
	"os"
	"os/exec"
	"strings"
	"syscall"
)

// RestrictFileOwnerOnly aplica una DACL NTFS exclusiva al usuario actual en Windows
// mediante icacls (sin ventana visible) para daemon.json, secrets.json y users.json (M-10).
func RestrictFileOwnerOnly(path string) error {
	path = strings.TrimSpace(path)
	if path == "" {
		return nil
	}
	user := strings.TrimSpace(os.Getenv("USERNAME"))
	if user == "" {
		return nil
	}
	if dom := strings.TrimSpace(os.Getenv("USERDOMAIN")); dom != "" {
		user = dom + `\` + user
	}
	cmd := exec.Command("icacls", path, "/inheritance:r", "/grant:r", user+":F")
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return cmd.Run()
}
