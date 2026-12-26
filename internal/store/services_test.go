package store

import (
	"slices"
	"testing"
)

func TestPendingSecrets(t *testing.T) {
	ctx := t.Context()
	dir := t.TempDir()
	s, err := Open(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	ref := Reference{ID: "test", Path: "/project"}
	if err := s.Insert(ctx, ref); err != nil {
		t.Fatal(err)
	}
	if err := s.StageSecret(ctx, "new"); err != nil {
		t.Fatal(err)
	}
	if err := s.StageSecret(ctx, "abandoned"); err != nil {
		t.Fatal(err)
	}
	cfg := Services{Environment: Environment{Variables: []Variable{{
		Name: "KEY", Sensitive: true, SecretRef: "new",
	}}}}
	if err := s.SaveServices(ctx, ref, cfg); err != nil {
		t.Fatal(err)
	}
	cfg.Version++
	cfg.Environment.Variables[0].Value = "unexpected plaintext"
	if err := s.SaveServices(ctx, ref, cfg); err == nil {
		t.Fatal("accepted sensitive value")
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	saved, err := s.Services(ctx, ref.ID)
	if err != nil {
		t.Fatal(err)
	}
	v := saved.Environment.Variables[0]
	if v.Value != "" || v.SecretRef != "new" {
		t.Fatal("rollback lost secret reference")
	}
	if pending, err := s.PendingSecrets(ctx); err != nil || !slices.Equal(pending, []string{"abandoned"}) {
		t.Fatalf("unexpected pending %+v %v", pending, err)
	}
	if err := s.FinishSecret(ctx, "abandoned"); err != nil {
		t.Fatal(err)
	}
	if err := s.Remove(ctx, ref.ID); err != nil {
		t.Fatal(err)
	}
	if pending, err := s.PendingSecrets(ctx); err != nil || !slices.Equal(pending, []string{"new"}) {
		t.Fatalf("unexpected retired %+v %v", pending, err)
	}
}
