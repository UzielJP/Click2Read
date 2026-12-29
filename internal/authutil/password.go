// Package authutil provee derivación y verificación PBKDF2-HMAC-SHA256 en Go
// stdlib puro para proteger salas compartidas en Click2Read sin arrastrar el
// servidor de publicación de sitios.
package authutil

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"strconv"
	"strings"
)

const (
	minPasswordLength    = 8
	pbkdf2Iterations     = 600000
	pbkdf2MinVerifyIters = 10000
	pbkdf2MaxVerifyIters = 2000000
	pbkdf2KeyLen         = 32
)

// HashPassword deriva un hash PBKDF2-HMAC-SHA256 salado sin dependencias externas
// para protección básica local y de túnel (Hito 10 · PV-1, FG-002). Nunca se
// guarda la contraseña en texto plano. Exige al menos 8 caracteres al crear.
func HashPassword(password string) (string, error) {
	if len([]rune(password)) < minPasswordLength {
		return "", errors.New("la contraseña debe tener al menos 8 caracteres")
	}
	if len(password) > 256 {
		return "", errors.New("la contraseña supera el máximo de 256 caracteres")
	}
	return derivePasswordHash(password, pbkdf2Iterations)
}

func derivePasswordHash(password string, iters int) (string, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	dk := pbkdf2SHA256([]byte(password), salt, iters, pbkdf2KeyLen)
	return fmt.Sprintf("pbkdf2-sha256$%d$%s$%s",
		iters,
		base64.RawStdEncoding.EncodeToString(salt),
		base64.RawStdEncoding.EncodeToString(dk),
	), nil
}

// parsePasswordHash valida el formato versionado del hash almacenado y devuelve
// sus iteraciones, sal y clave derivada. Soporta tanto el formato legado
// (pbkdf2-sha256$100000$...) como el actual (pbkdf2-sha256$600000$...).
func parsePasswordHash(storedHash string) (iters int, salt, dk []byte, ok bool) {
	parts := strings.Split(storedHash, "$")
	if len(parts) != 4 || parts[0] != "pbkdf2-sha256" {
		return 0, nil, nil, false
	}
	iters, err := strconv.Atoi(parts[1])
	if err != nil || iters < pbkdf2MinVerifyIters || iters > pbkdf2MaxVerifyIters {
		return 0, nil, nil, false
	}
	salt, err = base64.RawStdEncoding.DecodeString(parts[2])
	if err != nil || len(salt) < 8 {
		return 0, nil, nil, false
	}
	dk, err = base64.RawStdEncoding.DecodeString(parts[3])
	if err != nil || len(dk) == 0 {
		return 0, nil, nil, false
	}
	return iters, salt, dk, true
}

// NeedsRehash indica si un hash válido fue derivado con menos iteraciones que
// el parámetro actual (p. ej. 100.000 vs 600.000) y debe actualizarse al
// iniciar sesión (FG-002).
func NeedsRehash(storedHash string) bool {
	iters, _, _, ok := parsePasswordHash(storedHash)
	return ok && iters < pbkdf2Iterations
}

// VerifyPassword compara en tiempo constante una contraseña contra un hash
// generado por HashPassword, respetando las iteraciones registradas en el hash.
func VerifyPassword(password, storedHash string) bool {
	iters, salt, want, ok := parsePasswordHash(storedHash)
	if !ok {
		return false
	}
	got := pbkdf2SHA256([]byte(password), salt, iters, len(want))
	return subtle.ConstantTimeCompare(got, want) == 1
}

// pbkdf2SHA256 implementa RFC 2898 PBKDF2 con HMAC-SHA256 usando solo stdlib.
func pbkdf2SHA256(password, salt []byte, iter, keyLen int) []byte {
	hashLen := sha256.Size
	numBlocks := (keyLen + hashLen - 1) / hashLen
	dk := make([]byte, 0, numBlocks*hashLen)
	var blockIdx [4]byte
	for block := 1; block <= numBlocks; block++ {
		binary.BigEndian.PutUint32(blockIdx[:], uint32(block))
		mac := hmac.New(sha256.New, password)
		mac.Write(salt)
		mac.Write(blockIdx[:])
		u := mac.Sum(nil)
		t := make([]byte, len(u))
		copy(t, u)
		for i := 1; i < iter; i++ {
			mac.Reset()
			mac.Write(u)
			u = mac.Sum(nil)
			for j := range t {
				t[j] ^= u[j]
			}
		}
		dk = append(dk, t...)
	}
	return dk[:keyLen]
}
