package cli

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestAcquireDaemonStartLockExclusionAndStaleRecovery(t *testing.T) {
	dir := t.TempDir()

	release, ok := acquireDaemonStartLock(dir)
	if !ok {
		t.Fatal("esperaba adquirir el lock en directorio limpio")
	}

	if _, ok2 := acquireDaemonStartLock(dir); ok2 {
		release()
		t.Fatal("no debía adquirir el lock mientras otro titular lo mantiene activo")
	}

	release()
	release2, ok3 := acquireDaemonStartLock(dir)
	if !ok3 {
		t.Fatal("esperaba poder readquirir el lock luego de liberarlo")
	}
	release2()

	// Simular lock obsoleto (> 20 s) y verificar recuperación automática.
	lockPath := filepath.Join(dir, "daemon-start.lock")
	if err := os.WriteFile(lockPath, []byte("99999"), 0o600); err != nil {
		t.Fatal(err)
	}
	oldTime := time.Now().Add(-30 * time.Second)
	if err := os.Chtimes(lockPath, oldTime, oldTime); err != nil {
		t.Fatal(err)
	}

	release3, ok4 := acquireDaemonStartLock(dir)
	if !ok4 {
		t.Fatal("esperaba recuperar automáticamente un daemon-start.lock obsoleto (>20 s)")
	}
	release3()
}
