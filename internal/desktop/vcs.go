package desktop

import (
	"context"
	"errors"

	"workbench/internal/vcs"
	"workbench/internal/workspace"
)

func (s *WorkspaceService) VCSActivity(ctx context.Context) Activity {
	w := s.windows
	if w == nil || !w.fromMain(ctx) {
		return Activity{}
	}
	return w.activity.observe(0, w.isActive)
}

var errInactive = errors.New("请在主窗口聚焦后刷新版本管理")

func (s *WorkspaceService) VCSTools(ctx context.Context, id string) (workspace.VCSTools, error) {
	if !s.VCSActivity(ctx).IsActive {
		return workspace.VCSTools{}, errInactive
	}
	return s.registry.VCSTools(ctx, id)
}

func (s *WorkspaceService) SetVCSTool(ctx context.Context, id, tool string) error {
	if !s.VCSActivity(ctx).IsActive {
		return errInactive
	}
	return s.registry.SetVCSTool(ctx, id, tool)
}

func (s *WorkspaceService) repository(ctx context.Context, id, tool string) (vcs.Repository, error) {
	if !s.VCSActivity(ctx).IsActive {
		return vcs.Repository{}, errInactive
	}
	return s.registry.Repository(ctx, id, tool)
}

func (s *WorkspaceService) VCSHistory(ctx context.Context, id, tool string, all bool) (vcs.History, error) {
	repo, err := s.repository(ctx, id, tool)
	if err != nil {
		return vcs.History{}, err
	}
	return repo.History(ctx, all)
}

func (s *WorkspaceService) VCSFiles(ctx context.Context, id, tool, commit string) ([]vcs.File, error) {
	repo, err := s.repository(ctx, id, tool)
	if err != nil {
		return nil, err
	}
	return repo.Files(ctx, commit)
}

func (s *WorkspaceService) VCSPatch(
	ctx context.Context,
	id string,
	tool string,
	commit string,
	file vcs.File,
) (vcs.Patch, error) {
	repo, err := s.repository(ctx, id, tool)
	if err != nil {
		return vcs.Patch{}, err
	}
	return repo.Patch(ctx, commit, file)
}
