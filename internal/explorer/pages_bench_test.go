package explorer

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func BenchmarkMobileSearch(b *testing.B) {
	root := b.TempDir()
	s, err := Open(Options{Root: root, MetaDir: b.TempDir()})
	if err != nil {
		b.Fatal(err)
	}
	for i := 0; i < 20; i++ {
		dir := filepath.Join(root, fmt.Sprintf("folder%d", i))
		if err := os.Mkdir(dir, 0755); err != nil {
			b.Fatal(err)
		}
		for j := 0; j < 200; j++ {
			if err := os.WriteFile(filepath.Join(dir, fmt.Sprintf("Photo%d.jpg", j)), nil, 0600); err != nil {
				b.Fatal(err)
			}
		}
	}
	var cache PageCache
	opts := SearchOptions{Category: "image", FilesOnly: true, Limit: 200, SortBy: "name"}
	ctx := context.Background()
	// Warm filesystem and OS MIME registry equally before timing.
	if _, err := s.Search(ctx, opts); err != nil {
		b.Fatal(err)
	}
	b.Run("First", func(b *testing.B) {
		for b.Loop() {
			if r, err := cache.Search(ctx, s, opts); err != nil || r.Total != 4000 {
				b.Fatal(err, r.Total)
			}
		}
	})
	opts.Offset = 200
	b.Run("Next", func(b *testing.B) {
		for b.Loop() {
			if r, err := cache.Search(ctx, s, opts); err != nil || len(r.Entries) != 200 {
				b.Fatal(err)
			}
		}
	})
	b.Run("Rescan", func(b *testing.B) {
		for b.Loop() {
			if r, err := s.Search(ctx, opts); err != nil || len(r.Entries) != 200 {
				b.Fatal(err)
			}
		}
	})
}
