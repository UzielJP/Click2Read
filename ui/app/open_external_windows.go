//go:build windows

package app

import (
	"os/exec"
	"syscall"
)

func launchExternalFileOS(absPath string) error {
	// rundll32 url.dll,FileProtocolHandler evita invocar cmd.exe (cero inyección shell).
	cmd := exec.Command("rundll32.exe", "url.dll,FileProtocolHandler", absPath)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	return cmd.Start()
}
