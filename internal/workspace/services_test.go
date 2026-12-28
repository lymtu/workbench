package workspace

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"workbench/internal/store"
)

type testCredentials struct {
	values                     map[string]string
	readErr, addErr, deleteErr error
	afterAdd                   func()
}

func (s *testCredentials) Add(ref, value string) error {
	if s.addErr != nil {
		return s.addErr
	}
	s.values[ref] = value
	if s.afterAdd != nil {
		s.afterAdd()
	}
	return nil
}

func (s *testCredentials) Read(ref string) (string, error) {
	return s.values[ref], s.readErr
}

func (s *testCredentials) Delete(ref string) error {
	if s.deleteErr != nil {
		return s.deleteErr
	}
	delete(s.values, ref)
	return nil
}

func newServiceWorkspace(t *testing.T) (*Registry, string, *testCredentials) {
	t.Helper()
	r, id := newTestWorkspace(t)
	keys := &testCredentials{values: map[string]string{}}
	r.secrets = keys
	return r, id, keys
}

func TestServiceConfiguration(t *testing.T) {
	ctx := t.Context()
	r, id, _ := newServiceWorkspace(t)
	t.Setenv("SHELL", "/bin/sh")
	root, _, err := r.Shell(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	sub := filepath.Join(root, "app")
	if err := os.Mkdir(sub, 0700); err != nil {
		t.Fatal(err)
	}
	saved, err := r.SaveServices(ctx, id, store.Services{Services: []store.Service{{Command: "echo ok", Dir: sub}}})
	if err != nil {
		t.Fatal(err)
	}
	svc := saved.Services[0]
	if svc.Dir != "app" || svc.ID == "" {
		t.Fatalf("saved %+v", svc)
	}
	checkShell := func(want string) {
		t.Helper()
		got, err := r.ResolveService(ctx, id, svc.ID)
		if err != nil || got.Shell != want {
			t.Fatalf("launch shell %q, %v", got.Shell, err)
		}
	}
	checkShell("/bin/sh")
	saveShell := func(shell string) error {
		_, err := r.SaveAppSettings(ctx, store.AppSettings{AppShell: &store.Config{Shell: shell}})
		return err
	}
	if err := saveShell("sh"); err == nil {
		t.Fatal("relative shell accepted")
	}
	if err := saveShell("/bin/zsh"); err != nil {
		t.Fatal(err)
	}
	if err := saveShell(""); err == nil {
		t.Fatal("stale app shell accepted")
	}
	checkShell("/bin/zsh")
	if _, err := r.SaveConfig(ctx, id, store.Config{Shell: "/bin/bash"}); err != nil {
		t.Fatal(err)
	}
	checkShell("/bin/bash")
	saved.Services[0].Shell = "/bin/sh"
	saved, err = r.SaveServices(ctx, id, saved)
	if err != nil {
		t.Fatal(err)
	}
	checkShell("/bin/sh")
	if _, err := r.SaveServices(ctx, id, store.Services{}); err == nil {
		t.Fatal("stale config accepted")
	}
	if got, err := r.Services(ctx, id); err != nil || !reflect.DeepEqual(got, saved) {
		t.Fatalf("config %+v, %v", got, err)
	}
	other, err := r.Add(ctx, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := r.SaveServices(ctx, other.ID, store.Services{Services: saved.Services}); err == nil {
		t.Fatal("foreign id accepted")
	}
	if _, err := r.ResolveService(ctx, other.ID, svc.ID); err == nil {
		t.Fatal("foreign service resolved")
	}
	next, err := r.Relocate(ctx, id, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := r.ResolveService(ctx, id, svc.ID); err == nil {
		t.Fatal("missing app folder accepted")
	}
	if err := os.Mkdir(filepath.Join(next.Path, "app"), 0700); err != nil {
		t.Fatal(err)
	}
	got, err := r.ResolveService(ctx, id, svc.ID)
	if err != nil || got.Dir != filepath.Join(next.Path, "app") {
		t.Fatalf("launch dir %q, %v", got.Dir, err)
	}
}

func TestServiceValidation(t *testing.T) {
	r, id, keys := newServiceWorkspace(t)
	ctx := t.Context()
	for _, svc := range []store.Service{
		{Command: " "}, {Command: "a\x00b"}, {Command: "x", Dir: "missing"}, {Command: "x", Shell: "sh"},
		{Command: "x", AutoRestart: true, MaxRetries: 101, RetrySeconds: 1},
		{Command: "x", AutoRestart: true, MaxRetries: 1, RetrySeconds: 86401},
		{Command: "x", AutoRestart: true},
		{Command: "x", Environment: store.Environment{Files: []string{""}}},
		{Command: "x", Environment: store.Environment{Variables: []store.Variable{{Name: "1A"}}}},
		{Command: "x", Environment: store.Environment{Variables: []store.Variable{{Name: "A"}, {Name: "A"}}}},
		{Command: "x", Environment: store.Environment{Variables: []store.Variable{
			{Name: "B", Sensitive: true, IsSet: true},
		}}},
	} {
		cfg := store.Services{
			Environment: store.Environment{Variables: []store.Variable{{Name: "A", Sensitive: true, Value: "dummy"}}},
			Services:    []store.Service{svc},
		}
		if _, err := r.SaveServices(ctx, id, cfg); err == nil {
			t.Fatalf("accepted %+v", svc)
		}
		if len(keys.values) != 0 {
			t.Fatal("invalid request wrote credentials")
		}
	}
}

func TestServiceEnvironment(t *testing.T) {
	r, id, keys := newServiceWorkspace(t)
	ctx := t.Context()
	root, _, err := r.Shell(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	app := filepath.Join(root, "service")
	if err := os.Mkdir(app, 0700); err != nil {
		t.Fatal(err)
	}
	for file, content := range map[string]string{
		"a":         "A=file1\nB=file1\nC=file1",
		"b":         "A='file 2'\nEMPTY=\nX=expanded\nY=\"$X\"",
		"service/c": "C=file3\nD=lower\nSECRET=override",
		"bad":       "INVALID=\"redacted",
		".env":      "UNEXPECTED=oops",
	} {
		if err := os.WriteFile(filepath.Join(root, file), []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("A", "inherited")
	saved, err := r.SaveServices(ctx, id, store.Services{
		Environment: store.Environment{
			Files: []string{"a", "missing", filepath.Join(root, "b"), "bad"},
			Variables: []store.Variable{
				{Name: "B", Value: "manual"},
				{Name: "C", Value: "manual"},
				{Name: "SECRET", Sensitive: true, Value: "private"},
			},
		},
		Services: []store.Service{{
			Command: "run", Dir: "service",
			Environment: store.Environment{Files: []string{"c"}, Variables: []store.Variable{{Name: "D", Value: "highest"}}},
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	keys.readErr = errors.New("denied")
	launch, err := r.ResolveService(ctx, id, saved.Services[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		"A=file 2", "B=manual", "C=file3", "D=highest", "EMPTY=", "SECRET=override", "X=expanded", "Y=expanded",
	}
	if !slices.Equal(launch.Env, want) || os.Getenv("A") != "inherited" {
		t.Fatalf("values %v", launch.Env)
	}
	if len(launch.Warnings) != 2 {
		t.Fatalf("warnings %v", launch.Warnings)
	}
	if !strings.Contains(launch.Warnings[0], "missing") || strings.Contains(launch.Warnings[1], "redacted") {
		t.Fatalf("warnings %v", launch.Warnings)
	}
}

func TestServiceCredentials(t *testing.T) {
	r, id, keys := newServiceWorkspace(t)
	ctx := t.Context()
	secret := store.Variable{Name: "TOKEN", Value: "first-private", Sensitive: true}
	cfg := store.Services{
		Environment: store.Environment{Variables: []store.Variable{{Name: "TOKEN", Value: "fallback"}}},
		Services: []store.Service{{
			Command:     "run",
			Environment: store.Environment{Variables: []store.Variable{secret}},
		}},
	}
	denied := errors.New("denied")
	keys.addErr = denied
	if _, err := r.SaveServices(ctx, id, cfg); !errors.Is(err, denied) {
		t.Fatalf("add failure %v", err)
	}
	keys.addErr = nil
	saved, err := r.SaveServices(ctx, id, cfg)
	if err != nil {
		t.Fatal(err)
	}
	svc := saved.Services[0]
	v := svc.Environment.Variables[0]
	if !v.IsSet || v.Value != "" || v.SecretRef != "" {
		t.Fatal("unsafe public variable")
	}
	if cfg.Services[0].Environment.Variables[0] != secret {
		t.Fatal("save mutated caller input")
	}
	loaded, err := r.Services(ctx, id)
	if err != nil || !reflect.DeepEqual(saved, loaded) {
		t.Fatalf("reload %v", err)
	}
	loaded, err = r.SaveServices(ctx, id, loaded)
	if err != nil || len(keys.values) != 1 {
		t.Fatalf("retain %v", err)
	}
	keys.readErr = denied
	launch, err := r.ResolveService(ctx, id, svc.ID)
	if !errors.Is(err, denied) || !strings.Contains(err.Error(), "TOKEN") || len(launch.Env) != 0 {
		t.Fatalf("failed credential allowed fallback %v", err)
	}
	keys.readErr = nil
	loaded.Services[0].Environment.Variables[0].Value = "updated-private"
	saved, err = r.SaveServices(ctx, id, loaded)
	if err != nil || len(keys.values) != 2 {
		t.Fatalf("new credential %v", err)
	}
	keys.deleteErr = denied
	if err := r.CleanupSecrets(ctx); !errors.Is(err, denied) {
		t.Fatalf("cleanup %v", err)
	}
	keys.deleteErr = nil
	if err := r.CleanupSecrets(ctx); err != nil || len(keys.values) != 1 {
		t.Fatalf("retry cleanup %v", err)
	}
	launch, err = r.ResolveService(ctx, id, svc.ID)
	if err != nil || !slices.Contains(launch.Env, "TOKEN=updated-private") {
		t.Fatalf("new value %v", err)
	}
	saved.Services[0].Environment.Variables[0].Value = "discard"
	keys.afterAdd = func() {
		if err := r.Remove(ctx, id); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := r.SaveServices(ctx, id, saved); err == nil {
		t.Fatal("saved after removal")
	}
	if len(keys.values) != 1 {
		t.Fatal("failed save leaked new credential")
	}
	if err := r.CleanupSecrets(ctx); err != nil || len(keys.values) != 0 {
		t.Fatalf("remove cleanup %v", err)
	}
}

func TestServiceLayout(t *testing.T) {
	r, id, _ := newServiceWorkspace(t)
	ctx := t.Context()
	saved, err := r.SaveServices(ctx, id, store.Services{Services: []store.Service{{Command: "run"}}})
	if err != nil {
		t.Fatal(err)
	}
	sid := saved.Services[0].ID
	tabs := []store.Tab{
		{Target: "workspace", IsPinned: true},
		{Target: "config:" + sid},
		{Target: "service:" + sid, IsPinned: true},
	}
	layout := store.Layout{SidebarWidth: 260, Views: []store.View{{ID: id, Active: tabs[2].Target, Tabs: tabs}}}
	if err := r.SaveLayout(ctx, layout); err != nil {
		t.Fatal(err)
	}
	if got, err := r.Layout(ctx); err != nil || !reflect.DeepEqual(got, layout) {
		t.Fatalf("layout %+v %v", got, err)
	}
	if _, err := r.SaveServices(ctx, id, store.Services{Version: saved.Version}); err != nil {
		t.Fatal(err)
	}
	check := func() {
		got, err := r.Layout(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if got.Views[0].Active != "workspace" || !slices.Equal(got.Views[0].Tabs, tabs[:1]) {
			t.Fatalf("obsolete layout %+v", got)
		}
	}
	check()
	if err := r.SaveLayout(ctx, layout); err != nil {
		t.Fatal(err)
	}
	check()
}

func TestServiceGroups(t *testing.T) {
	r, id, _ := newServiceWorkspace(t)
	ctx := t.Context()
	save := func(c store.Services) store.Services {
		t.Helper()
		cfg, err := r.SaveServices(ctx, id, c)
		if err != nil {
			t.Fatal(err)
		}
		return cfg
	}
	cfg := save(store.Services{Services: []store.Service{{Command: "one"}, {Command: "two"}}})
	one, two := cfg.Services[0].ID, cfg.Services[1].ID
	cfg.Groups = []store.Group{{Name: "z", ServiceIDs: []string{two, one}}, {Name: "a"}}
	cfg = save(cfg)
	if got, err := r.Services(ctx, id); err != nil || !reflect.DeepEqual(got, cfg) {
		t.Fatal(got, err)
	}
	g := cfg.Groups[0]
	for _, groups := range [][]store.Group{
		{g, g}, {{ID: "unknown", Name: "unknown"}}, {{Name: " "}},
		{{Name: "bad", ServiceIDs: []string{"unknown"}}}, {{Name: "bad", ServiceIDs: []string{one, one}}},
	} {
		bad := cfg
		bad.Groups = groups
		if _, err := r.SaveServices(ctx, id, bad); err == nil {
			t.Fatal("accepted", bad)
		}
	}
	cfg.Services = cfg.Services[:1]
	cfg = save(cfg)
	if !slices.Equal(cfg.Groups[0].ServiceIDs, []string{one}) {
		t.Fatal(cfg)
	}
	target := "group:" + g.ID
	layout := store.Layout{SidebarWidth: 260, Views: []store.View{{ID: id, Active: target, Tabs: []store.Tab{{Target: target}}}}}
	if err := r.SaveLayout(ctx, layout); err != nil {
		t.Fatal(err)
	}
	if got, err := r.Layout(ctx); err != nil || !reflect.DeepEqual(got, layout) {
		t.Fatal(got, err)
	}
	cfg.Groups = cfg.Groups[1:]
	save(cfg)
	check := func() {
		got, err := r.Layout(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if got.Views[0].Active != "" || len(got.Views[0].Tabs) != 0 {
			t.Fatal(got)
		}
	}
	check()
	if err := r.SaveLayout(ctx, layout); err != nil {
		t.Fatal(err)
	}
	check()
}
