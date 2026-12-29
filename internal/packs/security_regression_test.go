package packs

import (
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSecurityRegressionsFFmpegWhitelistAndStrictHTTP(t *testing.T) {
	// H-5: FFmpeg incluye -protocol_whitelist file,pipe antes de -i.
	root := t.TempDir()
	in := filepath.Join(root, "clip.mp4")
	if err := os.WriteFile(in, []byte("fake-mp4"), 0o644); err != nil {
		t.Fatal(err)
	}
	args, _, _, _, err := BuildFFmpegArgs(FFmpegRequest{
		RootDir:   root,
		Operation: "trim",
		InputRel:  "clip.mp4",
		Duration:  "2",
	})
	if err != nil {
		t.Fatal(err)
	}
	joined := strings.Join(args, " ")
	if !strings.Contains(joined, "-protocol_whitelist file,pipe -i") {
		t.Fatalf("faltó -protocol_whitelist file,pipe antes de -i: %s", joined)
	}

	// H-7: IPs privadas/loopback/metadata bloqueadas y HTTPS obligatorio.
	for _, rawIP := range []string{"127.0.0.1", "10.0.0.1", "172.16.0.5", "192.168.1.10", "169.254.169.254", "100.64.0.1", "::1", "fe80::1", "0.0.0.0"} {
		if !isBlockedPackRemoteIP(net.ParseIP(rawIP)) {
			t.Errorf("isBlockedPackRemoteIP(%s) debió devolver true", rawIP)
		}
	}
	if isBlockedPackRemoteIP(net.ParseIP("93.184.216.34")) {
		t.Error("isBlockedPackRemoteIP bloqueó erróneamente IP pública")
	}
	c := NewStrictPacksHTTPClient()
	req, _ := http.NewRequest(http.MethodGet, "http://example.com/a.zip", nil)
	if err := c.CheckRedirect(req, []*http.Request{req}); err == nil {
		t.Error("NewStrictPacksHTTPClient permitió redirección HTTP")
	}
}
