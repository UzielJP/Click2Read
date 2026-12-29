//go:build !windows

package app

import (
	"os/exec"
	"runtime"
)

func launchExternalFileOS(absPath string) error {
	bin := "xdg-open"
	if runtime.GOOS == "darwin" {
		bin = "open"
	}
	return exec.Command(bin, absPath).Start()
}
