package workspace

import (
	"os"
	"path/filepath"
	"sync"
	"testing"

	"workbench/internal/store"
)

func TestConcurrentAdd(t *testing.T) {
	ctx := t.Context()
	db, err := store.Open(ctx, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	r := New(db)
	project := t.TempDir()
	alias := filepath.Join(t.TempDir(), "alias")
	if err := os.Symlink(project, alias); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	entries := make([]Entry, 8)
	for i := range entries {
		wg.Go(func() {
			path := project
			if i%2 == 0 {
				path = alias
			}
			entry, err := r.Add(ctx, path)
			if err != nil {
				t.Error(err)
				return
			}
			entries[i] = entry
		})
	}
	wg.Wait()
	for _, entry := range entries {
		if entry != entries[0] {
			t.Fatalf("different entries %+v", entries)
		}
	}
	got, err := r.List(ctx)
	if err != nil || len(got) != 1 {
		t.Fatalf("unexpected result %+v, %v", got, err)
	}
}
