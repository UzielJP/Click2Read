package share

import (
	"context"
	"testing"
	"time"
)

func TestYjsUpdatesSinceIsReadOnly(t *testing.T) {
	relay, err := NewYjsRelay(YjsRelayOptions{MaxDocs: 1, PollTimeout: 50 * time.Millisecond})
	if err != nil {
		t.Fatal(err)
	}
	defer relay.Close()
	resp, err := relay.UpdatesSince(context.Background(), "nonexistent-doc", 0, 20*time.Millisecond)
	if err != nil || len(resp.Updates) != 0 || resp.LastSeq != 0 {
		t.Fatalf("UpdatesSince inexistente inesperado: resp=%+v err=%v", resp, err)
	}
	// No debe haber creado el documento ni agotado MaxDocs=1.
	if _, err := relay.Append("real-doc", []byte{1, 2, 3}, "owner"); err != nil {
		t.Fatalf("UpdatesSince creó un doc fantasma y bloqueó Append: %v", err)
	}
}
