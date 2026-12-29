package secrets

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestStoreCRUDWithMockBackend(t *testing.T) {
	stateDir := t.TempDir()
	mock := NewMemoryBackend()
	store := New(Options{StateDir: stateDir, Backend: mock})

	if store.BackendName() != "memory-mock" {
		t.Fatalf("BackendName = %q", store.BackendName())
	}

	if err := store.Set("named:demo", "cloudflare-named-tunnel", "secret-val-1"); err != nil {
		t.Fatalf("Set: %v", err)
	}
	if err := store.Set("named:blog", "cloudflare-named-tunnel", "secret-val-2"); err != nil {
		t.Fatalf("Set 2: %v", err)
	}

	got, err := store.Get("named:demo")
	if err != nil || got != "secret-val-1" {
		t.Fatalf("Get = %q (err %v)", got, err)
	}

	names, err := store.List()
	if err != nil || strings.Join(names, ",") != "named:blog,named:demo" {
		t.Fatalf("List = %v (err %v)", names, err)
	}

	meta, err := store.ListMeta()
	if err != nil || len(meta) != 2 || meta[0].Type != "cloudflare-named-tunnel" || meta[0].UpdatedAt == "" {
		t.Fatalf("ListMeta = %+v (err %v)", meta, err)
	}
	// El índice de metadatos jamás contiene el valor del secreto.
	idxBytes, err := os.ReadFile(filepath.Join(stateDir, "secrets-index.json"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(idxBytes), "secret-val-") {
		t.Fatalf("secrets-index.json filtró valores de secretos: %s", string(idxBytes))
	}

	if err := store.Delete("named:demo"); err != nil {
		t.Fatalf("Delete: %v", err)
	}
	if _, err := store.Get("named:demo"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("Get tras Delete = %v, esperaba ErrNotFound", err)
	}
}

func TestFallback0600RequiresExplicitConsent(t *testing.T) {
	stateDir := t.TempDir()
	unavail := NewMemoryBackend()
	unavail.Unavailable = true

	// Sin consentimiento explícito: debe bloquearse.
	noConsent := New(Options{StateDir: stateDir, Backend: unavail, AllowFileFallback: false})
	if err := noConsent.Set("named:demo", "cloudflare-named-tunnel", "tok12345"); !errors.Is(err, ErrConsentRequired) {
		t.Fatalf("sin consentimiento obtuvo %v, esperaba ErrConsentRequired", err)
	}
	if _, err := os.Stat(filepath.Join(stateDir, "secrets.json")); !os.IsNotExist(err) {
		t.Fatal("no debía crear secrets.json sin consentimiento")
	}

	// Con consentimiento explícito: funciona usando archivo 0600.
	withConsent := New(Options{StateDir: stateDir, Backend: unavail, AllowFileFallback: true})
	if withConsent.BackendName() != "file-0600" {
		t.Fatalf("BackendName = %q, esperaba file-0600", withConsent.BackendName())
	}
	if err := withConsent.Set("named:demo", "cloudflare-named-tunnel", "tok12345"); err != nil {
		t.Fatalf("Set con fallback 0600: %v", err)
	}
	got, err := withConsent.Get("named:demo")
	if err != nil || got != "tok12345" {
		t.Fatalf("Get fallback = %q (err %v)", got, err)
	}
	if list, err := withConsent.List(); err != nil || len(list) != 1 {
		t.Fatalf("List fallback = %v err=%v", list, err)
	}
	if err := withConsent.Delete("named:demo"); err != nil {
		t.Fatalf("Delete fallback: %v", err)
	}
	if err := withConsent.Delete("named:demo"); err != nil {
		t.Fatalf("Delete idempotente no debía fallar, obtuve %v", err)
	}
	if err := withConsent.Set("", "t", "v"); err == nil {
		t.Fatal("Set con nombre vacío debía fallar")
	}
}

func TestLockedKeychainError(t *testing.T) {
	mock := NewMemoryBackend()
	mock.Locked = true
	store := New(Options{StateDir: t.TempDir(), Backend: mock})

	if _, err := store.Get("named:demo"); !errors.Is(err, ErrLocked) {
		t.Fatalf("esperaba ErrLocked, obtuvo %v", err)
	}
}
