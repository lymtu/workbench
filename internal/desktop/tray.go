package desktop

import (
	"context"

	"workbench/internal/store"
)

type TraySnapshot struct {
	Version    uint64          `json:"version"`
	Workspaces []TrayWorkspace `json:"workspaces"`
}

type TrayWorkspace struct {
	ID        string        `json:"id"`
	Name      string        `json:"name"`
	Available bool          `json:"available"`
	Services  []TrayService `json:"services"`
	Groups    []store.Group `json:"groups"`
}

type TrayService struct {
	ID      string `json:"id"`
	Command string `json:"command"`
}

// TraySnapshot 只返回列表所需字段。读取前分配序号，避免慢请求覆盖更新的查询。
func (s *WorkspaceService) TraySnapshot(ctx context.Context) (TraySnapshot, error) {
	version := s.reads.Add(1)
	entries, err := s.registry.List(ctx)
	if err != nil {
		return TraySnapshot{}, err
	}
	result := TraySnapshot{Version: version, Workspaces: make([]TrayWorkspace, 0, len(entries))}
	for _, entry := range entries {
		cfg, err := s.registry.Services(ctx, entry.ID)
		if err != nil {
			return TraySnapshot{}, err
		}
		row := TrayWorkspace{
			ID: entry.ID, Name: entry.Name, Available: entry.IsAvailable,
			Services: make([]TrayService, 0, len(cfg.Services)), Groups: cfg.Groups,
		}
		for _, svc := range cfg.Services {
			row.Services = append(row.Services, TrayService{ID: svc.ID, Command: svc.Command})
		}
		result.Workspaces = append(result.Workspaces, row)
	}
	return result, nil
}

func (s *WorkspaceService) ShowMain(workspaceID string) {
	s.windows.show(workspaceID, false)
}

func (s *WorkspaceService) Quit() {
	s.windows.app.Quit()
}

func (s *WorkspaceService) notifyPanel() {
	if s.windows != nil {
		send(s.windows.Panel, "workspace:changed", nil)
	}
}
