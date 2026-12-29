package explorer

import (
	"archive/zip"
	"bytes"
	"compress/zlib"
	"encoding/base64"
	"encoding/binary"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"unicode/utf16"
)

func TestListComicNaturalSortAndSkipsMacOSJunk(t *testing.T) {
	st, dir := newTestStore(t)
	cbzPath := filepath.Join(dir, "manga.cbz")

	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	entries := []struct {
		name string
		data []byte
	}{
		{"__MACOSX/._001.jpg", []byte("appledouble-junk")},
		{"._cover.png", []byte("appledouble-root")},
		{".DS_Store", []byte("ds-store")},
		{"10.jpg", []byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10}},
		{"2.jpg", []byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10}},
		{"1.jpg", []byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10}},
		{"spread.avif", []byte("fake-avif")},
		{"ComicInfo.xml", []byte("<ComicInfo/>")},
	}
	for _, en := range entries {
		w, err := zw.Create(en.name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write(en.data); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(cbzPath, buf.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}

	book, err := st.ListComic("manga.cbz")
	if err != nil {
		t.Fatalf("ListComic falló: %v", err)
	}
	want := []string{"1.jpg", "2.jpg", "10.jpg", "spread.avif"}
	if !reflect.DeepEqual(book.Pages, want) {
		t.Fatalf("orden/filtrado inesperado: got=%v want=%v", book.Pages, want)
	}
	if _, mime, err := st.ReadComicPage("manga.cbz", 3); err != nil || mime != "image/avif" {
		t.Fatalf("ReadComicPage(.avif) err=%v mime=%q", err, mime)
	}
}

func encodeUTF16LE(s string) []byte {
	u := utf16.Encode([]rune(s))
	out := make([]byte, len(u)*2)
	for i, v := range u {
		binary.LittleEndian.PutUint16(out[i*2:], v)
	}
	return out
}

// buildMinimalOLE2 construye un archivo MS-CFB v3 (sectores de 512 B) real con Root Entry
// y un stream "Quill" de tamaño arbitrario (almacenado vía FAT).
func buildMinimalOLE2(streamName string, streamData []byte) []byte {
	const (
		sectorSize        = 512
		freeSect   uint32 = 0xFFFFFFFF
		endOfChain uint32 = 0xFFFFFFFE
		fatSect    uint32 = 0xFFFFFFFD
	)
	numDataSectors := (len(streamData) + sectorSize - 1) / sectorSize
	if numDataSectors == 0 {
		numDataSectors = 1
	}
	// Layout de sectores (0-based tras header):
	// sector 0 = FAT
	// sector 1 = Directory
	// sector 2..2+numDataSectors-1 = Stream data
	totalSectors := 2 + numDataSectors
	buf := make([]byte, (1+totalSectors)*sectorSize)

	// Header MS-CFB v3.
	copy(buf[0:8], []byte{0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1})
	binary.LittleEndian.PutUint16(buf[24:26], 0x003E) // minor version
	binary.LittleEndian.PutUint16(buf[26:28], 0x0003) // major version 3
	binary.LittleEndian.PutUint16(buf[28:30], 0xFFFE) // byte order LE
	binary.LittleEndian.PutUint16(buf[30:32], 9)      // sector shift (512 B)
	binary.LittleEndian.PutUint16(buf[32:34], 6)      // mini sector shift (64 B)
	binary.LittleEndian.PutUint32(buf[44:48], 1)      // num FAT sectors
	binary.LittleEndian.PutUint32(buf[48:52], 1)      // first dir sector = 1
	binary.LittleEndian.PutUint32(buf[56:60], 4096)   // mini stream cutoff
	binary.LittleEndian.PutUint32(buf[60:64], endOfChain)
	binary.LittleEndian.PutUint32(buf[68:72], endOfChain)
	binary.LittleEndian.PutUint32(buf[76:80], 0) // DIFAT[0] = sector 0 (FAT)
	for i := 1; i < 109; i++ {
		binary.LittleEndian.PutUint32(buf[76+i*4:80+i*4], freeSect)
	}

	// Sector 0: FAT.
	fatOff := sectorSize
	for i := 0; i < sectorSize/4; i++ {
		binary.LittleEndian.PutUint32(buf[fatOff+i*4:], freeSect)
	}
	binary.LittleEndian.PutUint32(buf[fatOff+0*4:], fatSect)
	binary.LittleEndian.PutUint32(buf[fatOff+1*4:], endOfChain)
	for i := 0; i < numDataSectors; i++ {
		secIdx := 2 + i
		next := endOfChain
		if i+1 < numDataSectors {
			next = uint32(secIdx + 1)
		}
		binary.LittleEndian.PutUint32(buf[fatOff+secIdx*4:], next)
	}

	// Sector 1: Directory (Root Entry + stream).
	dirOff := 2 * sectorSize
	writeEntry := func(idx int, name string, objType byte, start uint32, sz uint32) {
		e := buf[dirOff+idx*128 : dirOff+(idx+1)*128]
		nb := encodeUTF16LE(name + "\x00")
		copy(e[0:64], nb)
		binary.LittleEndian.PutUint16(e[64:66], uint16(len(nb)))
		e[66] = objType
		e[67] = 1
		binary.LittleEndian.PutUint32(e[68:72], 0xFFFFFFFF)
		binary.LittleEndian.PutUint32(e[72:76], 0xFFFFFFFF)
		if idx == 0 {
			binary.LittleEndian.PutUint32(e[76:80], 1)
		} else {
			binary.LittleEndian.PutUint32(e[76:80], 0xFFFFFFFF)
		}
		binary.LittleEndian.PutUint32(e[116:120], start)
		binary.LittleEndian.PutUint32(e[120:124], sz)
	}
	writeEntry(0, "Root Entry", 5, endOfChain, 0)
	writeEntry(1, streamName, 2, 2, uint32(len(streamData)))

	// Sectors 2..N: stream data.
	copy(buf[3*sectorSize:], streamData)
	return buf
}

func buildJPEGWithExifThumbnailEOI() []byte {
	var j bytes.Buffer
	// SOI
	j.Write([]byte{0xFF, 0xD8})
	// APP1 EXIF conteniendo un marcador falso 0xFF 0xD9 (miniatura interna).
	exifPayload := append([]byte("Exif\x00\x00"), bytes.Repeat([]byte{0x42}, 32)...)
	exifPayload = append(exifPayload, 0xFF, 0xD9) // thumbnail EOI interno
	exifPayload = append(exifPayload, bytes.Repeat([]byte{0x55}, 24)...)
	j.Write([]byte{0xFF, 0xE1})
	var lenBuf [2]byte
	binary.BigEndian.PutUint16(lenBuf[:], uint16(len(exifPayload)+2))
	j.Write(lenBuf[:])
	j.Write(exifPayload)
	// APP2 ICC profile (antes rechazado por carveEmbeddedImages).
	iccPayload := bytes.Repeat([]byte{0x11}, 20)
	j.Write([]byte{0xFF, 0xE2})
	binary.BigEndian.PutUint16(lenBuf[:], uint16(len(iccPayload)+2))
	j.Write(lenBuf[:])
	j.Write(iccPayload)
	// SOS + datos de escaneo con byte-stuffing 0xFF 0x00 + EOI real.
	sosPayload := []byte{0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3F, 0x00}
	j.Write([]byte{0xFF, 0xDA})
	binary.BigEndian.PutUint16(lenBuf[:], uint16(len(sosPayload)+2))
	j.Write(lenBuf[:])
	j.Write(sosPayload)
	j.Write(bytes.Repeat([]byte{0xAA, 0xFF, 0x00, 0xBB}, 40))
	// EOI real al final.
	j.Write([]byte{0xFF, 0xD9})
	return j.Bytes()
}

func TestReadLegacyOLE2PublisherOddUTF16ZlibAndExifJPEG(t *testing.T) {
	st, dir := newTestStore(t)

	// 1. Texto UTF-16LE alineado en byte IMPAR (1 byte de prefijo).
	var stream bytes.Buffer
	stream.WriteByte(0x01)
	stream.Write(encodeUTF16LE("TituloPublisherImpar"))
	stream.Write([]byte{0x00, 0x00, 0x00, 0x00})

	// 2. Bloque zlib embebido típico de Publisher Quill/Contents.
	var zBuf bytes.Buffer
	zw := zlib.NewWriter(&zBuf)
	_, _ = zw.Write(encodeUTF16LE("ContenidoComprimidoPublisher"))
	_ = zw.Close()
	stream.Write(zBuf.Bytes())
	stream.Write([]byte{0x00, 0x00, 0x00, 0x00})

	// 3. JPEG con APP1 EXIF que incluye 0xFFD9 interno y APP2 ICC.
	jpgBytes := buildJPEGWithExifThumbnailEOI()
	stream.Write(jpgBytes)

	ole := buildMinimalOLE2("Quill", stream.Bytes())
	pubPath := filepath.Join(dir, "folleto.pub")
	if err := os.WriteFile(pubPath, ole, 0o644); err != nil {
		t.Fatal(err)
	}

	doc, err := st.ReadLegacyOLE2("folleto.pub")
	if err != nil {
		t.Fatalf("ReadLegacyOLE2 falló: %v", err)
	}

	joined := ""
	for _, b := range doc.Blocks {
		joined += b.Text + "\n"
	}
	if !strings.Contains(joined, "TituloPublisherImpar") {
		t.Fatalf("no extrajo UTF-16LE en offset impar; bloques=%q", joined)
	}
	if !strings.Contains(joined, "ContenidoComprimidoPublisher") {
		t.Fatalf("no extrajo texto descomprimido zlib de Publisher; bloques=%q", joined)
	}
	if len(doc.Images) != 1 {
		t.Fatalf("esperaba 1 imagen JPEG embebida, obtuve %d", len(doc.Images))
	}
	b64 := strings.TrimPrefix(doc.Images[0].DataURI, "data:image/jpeg;base64,")
	decoded, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		t.Fatalf("dataURI JPEG inválido: %v", err)
	}
	if !bytes.Equal(decoded, jpgBytes) {
		t.Fatalf("JPEG truncado o alterado: len=%d want=%d", len(decoded), len(jpgBytes))
	}
}

func FuzzLegacyOLE2Parser(f *testing.F) {
	seed := buildMinimalOLE2("Quill", append([]byte{0x01}, encodeUTF16LE("SemillaPublisher")...))
	f.Add(seed)
	f.Add(append([]byte{0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1}, make([]byte, 1024)...))
	f.Add(buildJPEGWithExifThumbnailEOI())

	f.Fuzz(func(t *testing.T, data []byte) {
		if len(data) > 256*1024 {
			return
		}
		oleMagic := []byte{0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1}
		if len(data) >= 8 && bytes.HasPrefix(data, oleMagic) {
			streams := extractOLE2Streams(data)
			bufs := make([][]byte, 0, len(streams)+5)
			bufs = append(bufs, streams...)
			for i, st := range streams {
				if i >= 4 {
					break
				}
				bufs = append(bufs, decompressEmbeddedZlib(st, 2)...)
			}
			bufs = append(bufs, data)
			_ = carveEmbeddedImagesFromBuffers(bufs, 8)
			_ = extractReadableOLETextFromBuffers(bufs, 50)
		} else {
			_ = findJPEGEnd(data, 0, len(data))
			_ = decompressEmbeddedZlib(data, 2)
		}
	})
}
