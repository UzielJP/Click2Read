// Package state resuelve el directorio de estado de Click2Read (~/.click2read o
// %APPDATA%\click2read en Windows) y migra de forma selectiva e idempotente los
// metadatos de lectura (explorer-meta y packs de lectura) desde directorios
// heredados (suiso, fischglas, click2site) sin copiar datos de publicación web.
package state

import (
	"os"
	"path/filepath"
	"runtime"
)

// Dir devuelve el directorio de estado de Click2Read.
// CLICK2READ_DIR (o SUISO_DIR / FISCHGLAS_DIR en entornos heredados) lo sobrescriben.
func Dir() (string, error) {
	for _, env := range []string{"CLICK2READ_DIR", "SUISO_DIR", "FISCHGLAS_DIR"} {
		if d := os.Getenv(env); d != "" {
			return d, nil
		}
	}
	target, legacies, err := DefaultDirsAll()
	if err != nil {
		return "", err
	}
	for _, legacy := range legacies {
		migrated, _ := MigrateLegacyReadDir(legacy, target)
		if migrated {
			break
		}
	}
	return target, nil
}

// DefaultDirs devuelve el directorio canónico de Click2Read y el heredado principal (suiso).
func DefaultDirs() (target, legacy string, err error) {
	t, legs, err := DefaultDirsAll()
	if err != nil {
		return "", "", err
	}
	if len(legs) > 0 {
		return t, legs[0], nil
	}
	return t, "", nil
}

// DefaultDirsAll devuelve el directorio canónico (click2read) y la lista ordenada
// de directorios heredados a inspeccionar (suiso, fischglas, click2site).
func DefaultDirsAll() (target string, legacies []string, err error) {
	if runtime.GOOS == "windows" {
		base, err := os.UserConfigDir()
		if err != nil {
			return "", nil, err
		}
		return filepath.Join(base, "click2read"), []string{
			filepath.Join(base, "suiso"),
			filepath.Join(base, "fischglas"),
			filepath.Join(base, "click2site"),
		}, nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", nil, err
	}
	return filepath.Join(home, ".click2read"), []string{
		filepath.Join(home, ".suiso"),
		filepath.Join(home, ".fischglas"),
		filepath.Join(home, ".click2site"),
	}, nil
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
