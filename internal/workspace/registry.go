package workspace

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"unicode/utf8"

	"workbench/internal/secret"
	"workbench/internal/store"
)

type Registry struct {
	store   *store.Store
	secrets credentialStore
	// 清理任务不能回收尚未提交的条目或启动时正在读取的旧引用。
	secretMu sync.RWMutex
	// 将身份检查和写入串行化，避免并发添加别名。检查文件系统时不持有数据库事务。
	mu sync.Mutex
}

func New(s *store.Store) *Registry { return &Registry{store: s, secrets: secret.Keychain{}} }

type Entry struct {
	ID          string
	Path        string
	Name        string
	IsAvailable bool
}

func entry(ref store.Reference, available bool) Entry {
	return Entry{ID: ref.ID, Path: ref.Path, Name: filepath.Base(ref.Path), IsAvailable: available}
}

func (r *Registry) List(ctx context.Context) ([]Entry, error) {
	refs, err := r.store.References(ctx)
	if err != nil {
		return nil, err
	}
	entries := make([]Entry, 0, len(refs))
	for _, ref := range refs {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		_, err := directory(ref.Path)
		entries = append(entries, entry(ref, err == nil))
	}
	return entries, nil
}

func directory(path string) (os.FileInfo, error) {
	// 要求目标可遍历，避免旧路径变成命名管道时打开阻塞。
	file, err := os.Open(path + string(os.PathSeparator) + ".")
	if err != nil {
		return nil, fmt.Errorf("无法打开目录: %w", err)
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return nil, fmt.Errorf("读取目录信息失败: %w", err)
	}
	if !info.IsDir() {
		return nil, errors.New("请选择目录")
	}
	return info, nil
}

func (r *Registry) Add(ctx context.Context, path string) (Entry, error) {
	return r.save(ctx, "", path)
}

func (r *Registry) Relocate(ctx context.Context, id, path string) (Entry, error) {
	if id == "" {
		return Entry{}, errors.New("工作区标识为空")
	}
	return r.save(ctx, id, path)
}

func (r *Registry) save(ctx context.Context, id, path string) (Entry, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if !filepath.IsAbs(path) {
		return Entry{}, errors.New("请选择绝对路径")
	}
	real, err := filepath.EvalSymlinks(path)
	if err != nil {
		return Entry{}, fmt.Errorf("解析目录失败: %w", err)
	}
	if !utf8.ValidString(real) {
		return Entry{}, errors.New("目录名无法用 UTF-8 表示")
	}
	target, err := directory(real)
	if err != nil {
		return Entry{}, err
	}
	refs, err := r.store.References(ctx)
	if err != nil {
		return Entry{}, err
	}
	for _, ref := range refs {
		if err := ctx.Err(); err != nil {
			return Entry{}, err
		}
		if ref.ID == id {
			continue
		}
		info, err := os.Stat(ref.Path)
		sameDirectory := err == nil && os.SameFile(target, info)
		if ref.Path != real && !sameDirectory {
			continue
		}
		if id != "" {
			return Entry{}, errors.New("该目录已被其他工作区引用")
		}
		return entry(ref, true), nil
	}
	ref := store.Reference{ID: id, Path: real}
	if id == "" {
		ref.ID = rand.Text()
		err = r.store.Insert(ctx, ref)
	} else {
		err = r.store.Relocate(ctx, ref)
	}
	if err != nil {
		return Entry{}, err
	}
	return entry(ref, true), nil
}

func (r *Registry) Remove(ctx context.Context, id string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.store.Remove(ctx, id)
}
