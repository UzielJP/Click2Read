package daemon

import (
	"bytes"
	"image"
	"image/draw"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"os"
	"runtime"
	"strings"
)

const (
	thumbMaxEdge          = 160
	thumbMaxInputBytes    = 24 << 20 // 24 MiB
	thumbMaxDirectBytes   = 2 << 20  // 2 MiB para formatos nativos del WebView (WebP/AVIF/BMP/ICO)
	thumbMaxDecodeCfgRead = 2 << 20  // 2 MiB para tolerar EXIF/XMP/UltraHDR antes de SOF
	thumbMaxPixels        = 64_000_000
	thumbPlaceholder      = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#e6f4fc"/><rect x="10" y="14" width="44" height="36" rx="5" fill="#7fc3ee" opacity=".35"/><path d="M12 46l13-13 10 9 7-7 10 11H12z" fill="#2b84cf"/><circle cx="43" cy="24" r="4" fill="#2b84cf"/></svg>`
)

// detectRealImageMIME identifica el Content-Type real por firma mágica para evitar
// bloqueos bajo nosniff cuando una captura .jpg contiene en realidad bytes PNG, WebP o HEIF.
func detectRealImageMIME(head []byte, fallback string) string {
	switch {
	case len(head) >= 3 && head[0] == 0xFF && head[1] == 0xD8 && head[2] == 0xFF:
		return "image/jpeg"
	case len(head) >= 8 && bytes.Equal(head[:8], []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}):
		return "image/png"
	case len(head) >= 12 && string(head[:4]) == "RIFF" && string(head[8:12]) == "WEBP":
		return "image/webp"
	case len(head) >= 6 && (string(head[:6]) == "GIF87a" || string(head[:6]) == "GIF89a"):
		return "image/gif"
	case len(head) >= 2 && head[0] == 'B' && head[1] == 'M':
		return "image/bmp"
	case len(head) >= 4 && bytes.Equal(head[:4], []byte{0x00, 0x00, 0x01, 0x00}):
		return "image/x-icon"
	case len(head) >= 12 && string(head[4:8]) == "ftyp":
		switch strings.ToLower(string(head[8:12])) {
		case "avif", "avis":
			return "image/avif"
		case "heic", "heix", "hevc", "hevx", "mif1", "msf1":
			return "image/heic"
		}
	}
	return fallback
}

func isBrowserNativeThumbFallbackMIME(m string) bool {
	switch m {
	case "image/webp", "image/avif", "image/bmp", "image/x-icon":
		return true
	}
	return false
}

// thumbSem limita la decodificación simultánea de miniaturas para mantener
// estable la memoria RSS en Android (LMKD) y escritorio.
var thumbSem = make(chan struct{}, thumbnailWorkers(runtime.GOOS))

func thumbnailWorkers(platform string) int {
	if platform == "android" {
		return 1
	}
	return 4
}

// serveImageThumbnail devuelve una miniatura JPEG liviana (≤160×160, ~4 KB)
// en Go stdlib puro para evitar que Android WebView cargue fotos de 12 MP en
// las filas de la lista y dispare OOM. Si el formato no es decodificable por
// stdlib (p. ej. WebP/AVIF) o supera el tope seguro, devuelve un SVG liviano.
func serveImageThumbnail(w http.ResponseWriter, r *http.Request, f *os.File, size int64) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Cache-Control", "private, max-age=300")

	if size <= 0 || size > thumbMaxInputBytes {
		serveThumbPlaceholder(w)
		return
	}

	select {
	case thumbSem <- struct{}{}:
		defer func() { <-thumbSem }()
	case <-r.Context().Done():
		return
	}

	// Leer dimensiones primero antes de decodificar píxeles (protección anti-bomba de RAM).
	// Tope de 2 MiB para tolerar fotos/screenshots con EXIF/XMP/UltraHDR grandes.
	cfg, _, err := image.DecodeConfig(io.LimitReader(f, thumbMaxDecodeCfgRead))
	if err != nil {
		if serveDirectWebThumbFallback(w, r, f, size) {
			return
		}
		serveThumbPlaceholder(w)
		return
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || int64(cfg.Width)*int64(cfg.Height) > thumbMaxPixels {
		serveThumbPlaceholder(w)
		return
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		serveThumbPlaceholder(w)
		return
	}

	src, _, err := image.Decode(io.LimitReader(f, thumbMaxInputBytes))
	if err != nil {
		if serveDirectWebThumbFallback(w, r, f, size) {
			return
		}
		serveThumbPlaceholder(w)
		return
	}

	dst := downscaleImage(src, thumbMaxEdge)
	var out bytes.Buffer
	if err := jpeg.Encode(&out, dst, &jpeg.Options{Quality: 75}); err != nil {
		serveThumbPlaceholder(w)
		return
	}
	w.Header().Set("Content-Type", "image/jpeg")
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(out.Bytes())
	}
}

func serveDirectWebThumbFallback(w http.ResponseWriter, r *http.Request, f *os.File, size int64) bool {
	if size <= 0 || size > thumbMaxDirectBytes {
		return false
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return false
	}
	var head [512]byte
	n, _ := io.ReadFull(f, head[:])
	realMime := detectRealImageMIME(head[:n], "")
	if !isBrowserNativeThumbFallbackMIME(realMime) {
		return false
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return false
	}
	w.Header().Set("Content-Type", realMime)
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = io.Copy(w, io.LimitReader(f, thumbMaxDirectBytes))
	}
	return true
}

func serveThumbPlaceholder(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "image/svg+xml; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(thumbPlaceholder))
}

func downscaleImage(src image.Image, maxEdge int) image.Image {
	b := src.Bounds()
	sw, sh := b.Dx(), b.Dy()
	if sw <= 0 || sh <= 0 {
		return src
	}
	if sw <= maxEdge && sh <= maxEdge {
		rgba := image.NewRGBA(image.Rect(0, 0, sw, sh))
		draw.Draw(rgba, rgba.Bounds(), src, b.Min, draw.Src)
		return rgba
	}
	var dw, dh int
	if sw >= sh {
		dw = maxEdge
		dh = (sh * maxEdge) / sw
	} else {
		dh = maxEdge
		dw = (sw * maxEdge) / sh
	}
	if dw < 1 {
		dw = 1
	}
	if dh < 1 {
		dh = 1
	}
	dst := image.NewRGBA(image.Rect(0, 0, dw, dh))
	for y := 0; y < dh; y++ {
		sy := b.Min.Y + (y*sh)/dh
		for x := 0; x < dw; x++ {
			sx := b.Min.X + (x*sw)/dw
			dst.Set(x, y, src.At(sx, sy))
		}
	}
	return dst
}
