package logstore

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
)

func validID(id string) bool {
	if id == "" || len(id) > 128 {
		return false
	}
	for _, c := range id {
		letter := c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z'
		digit := c >= '0' && c <= '9'
		if !letter && !digit && c != '-' {
			return false
		}
	}
	return true
}

type visit func(*os.Root) error

// 每次只在父目录句柄下打开一级目录，并核对实际身份，拒绝指向其它工作区的内部链接。
func child(parent *os.Root, name string, create bool, fn visit) error {
	info, err := parent.Lstat(name)
	if errors.Is(err, fs.ErrNotExist) {
		if !create {
			return nil
		}
		if err := parent.Mkdir(name, 0700); err != nil {
			return err
		}
		info, err = parent.Lstat(name)
	}
	if err != nil {
		return err
	}
	if !info.IsDir() || info.Mode().Perm()&0077 != 0 {
		return fmt.Errorf("日志目录类型或权限异常 %q", name)
	}
	dir, err := parent.OpenRoot(name)
	if err != nil {
		return err
	}
	defer dir.Close()
	actual, err := dir.Stat(".")
	if err != nil {
		return err
	}
	if !os.SameFile(info, actual) {
		return fmt.Errorf("日志目录已替换 %q", name)
	}
	return fn(dir)
}

func (s *Store) withLogs(create bool, fn visit) error {
	root, err := os.OpenRoot(s.dir)
	if err != nil {
		return fmt.Errorf("打开应用数据目录失败: %w", err)
	}
	defer root.Close()
	return child(
		root,
		"logs",
		create,
		fn,
	)
}

func (s *Store) withService(workspaceID, serviceID string, create bool, fn visit) error {
	if !validID(workspaceID) || !validID(serviceID) {
		return errors.New("工作区或服务标识无效")
	}
	return s.withLogs(create, func(logs *os.Root) error {
		service := func(workspace *os.Root) error {
			return child(
				workspace,
				serviceID,
				create,
				fn,
			)
		}
		return child(
			logs,
			workspaceID,
			create,
			service,
		)
	})
}

// walk 使用空筛选条件遍历，逐个收集错误，损坏的服务目录不会影响其它服务。
func (s *Store) walk(workspaceID, serviceID string, remove bool) error {
	return s.withLogs(false, func(logs *os.Root) error {
		prune := func(dir *os.Root) error {
			_, err := s.limits.prune(dir, 0, remove)
			return err
		}
		workspace := func(dir *os.Root) error {
			return visitIDs(
				dir,
				serviceID,
				remove,
				prune,
			)
		}
		return visitIDs(
			logs,
			workspaceID,
			remove && serviceID == "",
			workspace,
		)
	})
}

func visitIDs(parent *os.Root, id string, remove bool, fn visit) error {
	ids := []string{id}
	if id == "" {
		entries, err := fs.ReadDir(parent.FS(), ".")
		if err != nil {
			return err
		}
		ids = []string{}
		for _, entry := range entries {
			if validID(entry.Name()) {
				ids = append(ids, entry.Name())
			}
		}
	}
	var result error
	for _, name := range ids {
		err := child(
			parent,
			name,
			false,
			fn,
		)
		if err == nil && remove {
			err = parent.Remove(name)
			if errors.Is(err, fs.ErrNotExist) {
				err = nil
			}
		}
		result = errors.Join(result, err)
	}
	return result
}
