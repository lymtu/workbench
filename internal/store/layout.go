package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
)

type Layout struct {
	Selected      string `json:"selected"`
	SidebarWidth  int    `json:"sidebarWidth"`
	IsSidebarOpen bool   `json:"sidebarOpen"`
	Views         []View `json:"views"`
}

type View struct {
	ID         string `json:"id"`
	IsExpanded bool   `json:"expanded"`
	Active     string `json:"active"`
	Tabs       []Tab  `json:"tabs"`
}

type Tab struct {
	Target    string `json:"target"`
	IsPinned  bool   `json:"pinned"`
	ScrollTop int    `json:"scrollTop"`
}

type layoutDocument struct {
	Version int    `json:"version"`
	Layout  Layout `json:"layout"`
}

func (s *Store) Layout(ctx context.Context) (Layout, error) {
	return readLayout(s.db.QueryRowContext(ctx, "SELECT data FROM layout WHERE id=1"))
}

func readLayout(row *sql.Row) (Layout, error) {
	var data string
	if err := row.Scan(&data); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Layout{SidebarWidth: 260, IsSidebarOpen: true, Views: []View{}}, nil
		}
		return Layout{}, fmt.Errorf("读取布局失败: %w", err)
	}
	var doc layoutDocument
	if err := json.Unmarshal([]byte(data), &doc); err != nil {
		return Layout{}, fmt.Errorf("解析布局失败: %w", err)
	}
	if doc.Version != 1 {
		return Layout{}, fmt.Errorf("不支持的布局版本 %d", doc.Version)
	}
	return doc.Layout, nil
}

func (s *Store) SaveLayout(ctx context.Context, l Layout) error {
	return s.write(ctx, func(ctx context.Context, tx *sql.Tx) error {
		// 旧请求即使晚于移除操作到达，也无法恢复已移除工作区的界面状态。
		if err := checkLayoutReferences(ctx, tx, l); err != nil {
			return err
		}
		return writeLayout(ctx, tx, l)
	})
}

func checkLayoutReferences(ctx context.Context, tx *sql.Tx, l Layout) error {
	pending := make(map[string]bool, len(l.Views))
	for _, v := range l.Views {
		pending[v.ID] = true
	}
	if l.Selected != "" {
		pending[l.Selected] = true
	}
	rows, err := tx.QueryContext(ctx, "SELECT id FROM workspaces")
	if err != nil {
		return fmt.Errorf("查询工作区标识失败: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return fmt.Errorf("读取工作区标识失败: %w", err)
		}
		delete(pending, id)
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("核对工作区标识失败: %w", err)
	}
	if len(pending) != 0 {
		return errors.New("布局引用的工作区不存在")
	}
	return nil
}

func writeLayout(ctx context.Context, tx *sql.Tx, l Layout) error {
	data, err := json.Marshal(layoutDocument{Version: 1, Layout: l})
	if err != nil {
		return fmt.Errorf("编码布局失败: %w", err)
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO layout(id,data) VALUES(1,?)
ON CONFLICT(id) DO UPDATE SET data=excluded.data`, string(data))
	if err != nil {
		return fmt.Errorf("保存布局失败: %w", err)
	}
	return nil
}

func removeView(ctx context.Context, tx *sql.Tx, id string) error {
	l, err := readLayout(tx.QueryRowContext(ctx, "SELECT data FROM layout WHERE id=1"))
	if err != nil {
		return err
	}
	count := len(l.Views)
	l.Views = slices.DeleteFunc(l.Views, func(v View) bool { return v.ID == id })
	if l.Selected == id {
		l.Selected = ""
	} else if count == len(l.Views) {
		return nil
	}
	return writeLayout(ctx, tx, l)
}
