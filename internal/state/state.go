// Package state resuelve el directorio de estado de Click2Read (~/.click2read o
// %APPDATA%\click2read en Windows) y migra de forma selectiva e idempotente los
// metadatos de lectura (explorer-meta y packs de lectura) desde directorios
// heredados (click2read, click2read, click2read) sin copiar datos de publicación web.
package state

import (
	"os"
	"path/filepath"
	"runtime"
)

// Dir devuelve el directorio de estado de Click2Read.
// CLICK2READ_DIR lo sobrescribe.
func Dir() (string, error) {
	if d := os.Getenv("CLICK2READ_DIR"); d != "" {
		return d, nil
	}
	target, _, err := DefaultDirsAll()
	if err != nil {
		return "", err
	}
	return target, nil
}

// DefaultDirs devuelve el directorio canónico de Click2Read.
func DefaultDirs() (target, legacy string, err error) {
	t, _, err := DefaultDirsAll()
	if err != nil {
		return "", "", err
	}
	return t, "", nil
}

// DefaultDirsAll devuelve el directorio canónico (click2read).
func DefaultDirsAll() (target string, legacies []string, err error) {
	if runtime.GOOS == "windows" {
		base, err := os.UserConfigDir()
		if err != nil {
			return "", nil, err
		}
		return filepath.Join(base, "click2read"), nil, nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", nil, err
	}
	return filepath.Join(home, ".click2read"), nil, nil
}

// Ensure crea dir con permisos restrictivos (0700 en Unix).
func Ensure(dir string) error {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	if runtime.GOOS != "windows" {
		return os.Chmod(dir, 0o700)
	}
	return nil
}

// MigrateLegacyDir mantiene compatibilidad de nombre delegando en MigrateLegacyReadDir.
func MigrateLegacyDir(legacyDir, targetDir string) (bool, error) {
	return MigrateLegacyReadDir(legacyDir, targetDir)
}
