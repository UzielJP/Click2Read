//go:build windows

package installer

import "testing"

func TestValidateInstallDirRejectsShellMeta(t *testing.T) {
	for _, bad := range []string{"", `C:\foo"bar`, `C:\a&b`, `C:\a|b`, `C:\a%PATH%`, `C:\a^b`, `C:\a;b`, "C:\\a`b", "C:\\a\nb", `C:\$env`} {
		if err := validateInstallDir(bad); err == nil {
			t.Errorf("validateInstallDir(%q) debió devolver error", bad)
		}
	}
	if err := validateInstallDir(`C:\Users\Usuario\AppData\Local\Click2Read`); err != nil {
		t.Errorf("validateInstallDir válido rechazado: %v", err)
	}
}
