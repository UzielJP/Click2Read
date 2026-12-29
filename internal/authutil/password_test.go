package authutil

import "testing"

func TestHashAndVerifyPassword(t *testing.T) {
	if _, err := HashPassword("corta"); err == nil {
		t.Fatal("se esperaba rechazo de contraseñas < 8 caracteres")
	}
	h, err := HashPassword("clave-segura-123")
	if err != nil {
		t.Fatalf("HashPassword err: %v", err)
	}
	if !VerifyPassword("clave-segura-123", h) {
		t.Fatal("VerifyPassword debía aceptar la contraseña correcta")
	}
	if VerifyPassword("otra-clave-999", h) {
		t.Fatal("VerifyPassword debía rechazar contraseña incorrecta")
	}
	if NeedsRehash(h) {
		t.Fatal("un hash recién creado no debe requerir rehash")
	}
	legacy, err := derivePasswordHash("clave-segura-123", 100000)
	if err != nil {
		t.Fatal(err)
	}
	if !VerifyPassword("clave-segura-123", legacy) {
		t.Fatal("debe seguir verificando hashes legados 100k")
	}
	if !NeedsRehash(legacy) {
		t.Fatal("hash 100k debe marcarse para rehash")
	}
}
