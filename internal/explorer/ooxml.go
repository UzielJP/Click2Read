package explorer

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"encoding/xml"
	"errors"
	"io"
	"path"
	"strings"
)

// ---- Helpers OOXML comunes ----

func indexZipFiles(files []*zip.File) map[string]*zip.File {
	m := make(map[string]*zip.File, len(files))
	for _, f := range files {
		m[f.Name] = f
	}
	return m
}

func readZipFileBytes(zf *zip.File, maxBytes int64) ([]byte, error) {
	rc, err := zf.Open()
	if err != nil {
		return nil, err
	}
	defer rc.Close()
	return io.ReadAll(io.LimitReader(rc, maxBytes))
}

func parseOOXMLRels(zf *zip.File, baseDir string) map[string]string {
	out := map[string]string{}
	if zf == nil {
		return out
	}
	raw, err := readZipFileBytes(zf, 2<<20)
	if err != nil {
		return out
	}
	dec := xml.NewDecoder(bytes.NewReader(raw))
	for {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		if se, ok := tok.(xml.StartElement); ok && se.Name.Local == "Relationship" {
			var id, target string
			for _, a := range se.Attr {
				switch a.Name.Local {
				case "Id":
					id = a.Value
				case "Target":
					target = a.Value
				}
			}
			if id != "" && target != "" {
				if strings.HasPrefix(target, "/") {
					out[id] = strings.TrimPrefix(target, "/")
				} else {
					out[id] = path.Clean(baseDir + "/" + target)
				}
			}
		}
	}
	return out
}

func rebuildZipWithReplacements(orig []*zip.File, replacements map[string][]byte) ([]byte, error) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, f := range orig {
		if rep, ok := replacements[f.Name]; ok {
			hdr := f.FileHeader
			hdr.CompressedSize64 = 0
			hdr.UncompressedSize64 = 0
			hdr.CRC32 = 0
			hdr.Method = zip.Deflate
			w, err := zw.CreateHeader(&hdr)
			if err != nil {
				return nil, err
			}
			if _, err := w.Write(rep); err != nil {
				return nil, err
			}
			continue
		}
		// Copiar todas las entradas no modificadas intactas.
		if err := zw.Copy(f); err != nil {
			return nil, err
		}
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func validateOOXMLZip(data []byte) error {
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return err
	}
	if len(zr.File) == 0 {
		return errors.New("archivo OOXML vacío")
	}
	return nil
}

func extractEmbeddedMedia(files []*zip.File, prefix string, maxCount int) []DOCXImage {
	var out []DOCXImage
	for _, f := range files {
		if len(out) >= maxCount {
			break
		}
		if !strings.HasPrefix(f.Name, prefix) {
			continue
		}
		if img, ok := zipFileToDataURI(f); ok {
			out = append(out, img)
		}
	}
	return out
}

func zipFileToDataURI(f *zip.File) (DOCXImage, bool) {
	ext := strings.ToLower(path.Ext(f.Name))
	var mimeType string
	switch ext {
	case ".png":
		mimeType = "image/png"
	case ".jpg", ".jpeg":
		mimeType = "image/jpeg"
	case ".gif":
		mimeType = "image/gif"
	case ".webp":
		mimeType = "image/webp"
	default:
		return DOCXImage{}, false
	}
	if f.UncompressedSize64 > 4<<20 {
		return DOCXImage{}, false
	}
	data, err := readZipFileBytes(f, 4<<20)
	if err != nil {
		return DOCXImage{}, false
	}
	return DOCXImage{
		Name:    path.Base(f.Name),
		Mime:    mimeType,
		DataURI: "data:" + mimeType + ";base64," + base64.StdEncoding.EncodeToString(data),
	}, true
}

func escapeXMLText(s string) string {
	var b bytes.Buffer
	_ = xml.EscapeText(&b, []byte(s))
	return b.String()
}

func unescapeXMLText(s string) string {
	r := strings.NewReplacer("&amp;", "&", "&lt;", "<", "&gt;", ">", "&quot;", `"`, "&apos;", "'")
	return r.Replace(s)
}

func clampPercent(v float64) float64 {
	if v < 0 {
		return 0
	}
	if v > 100 {
		return 100
	}
	return v
}

func readFileAll(absPath string) ([]byte, error) {
	f, err := openFileReadOnly(absPath)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return io.ReadAll(io.LimitReader(f, MaxSaveBytes))
}
