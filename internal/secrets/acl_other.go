//go:build !windows

package secrets

import "os"

// RestrictFileOwnerOnly asegura permisos 0600 en sistemas POSIX (M-10).
func RestrictFileOwnerOnly(path string) error {
	if path == "" {
		return nil
	}
	return os.Chmod(path, 0o600)
}
