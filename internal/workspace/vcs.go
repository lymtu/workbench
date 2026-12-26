package workspace

import (
	"context"
	"errors"

	"workbench/internal/vcs"
)

type VCSTools struct {
	HasGit   bool   `json:"git"`
	HasJJ    bool   `json:"jj"`
	Selected string `json:"selected"`
}

func (r *Registry) VCSTools(ctx context.Context, id string) (VCSTools, error) {
	_, tools, err := r.detectVCS(ctx, id)
	return tools, err
}

func (r *Registry) detectVCS(ctx context.Context, id string) (string, VCSTools, error) {
	path, preferred, err := r.store.VCSConfig(ctx, id)
	if err != nil {
		return "", VCSTools{}, err
	}
	markers, err := vcs.Detect(path)
	if err != nil {
		return "", VCSTools{}, err
	}
	tools := VCSTools{HasGit: markers.Git, HasJJ: markers.JJ}
	switch {
	case tools.HasGit && preferred == "git":
		tools.Selected = "git"
	case tools.HasJJ:
		tools.Selected = "jj"
	case tools.HasGit:
		tools.Selected = "git"
	}
	return path, tools, nil
}

func (r *Registry) SetVCSTool(ctx context.Context, id, tool string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	tools, err := r.VCSTools(ctx, id)
	if err != nil {
		return err
	}
	hasGit := tool == "git" && tools.HasGit
	hasJJ := tool == "jj" && tools.HasJJ
	if !hasGit && !hasJJ {
		return errors.New("工作区根目录没有所选仓库")
	}
	return r.store.SetVCSTool(ctx, id, tool)
}

func (r *Registry) Repository(ctx context.Context, id, tool string) (vcs.Repository, error) {
	path, tools, err := r.detectVCS(ctx, id)
	if err != nil {
		return vcs.Repository{}, err
	}
	if tool == "" || tool != tools.Selected {
		return vcs.Repository{}, errors.New("版本工具已失效，请刷新")
	}
	return vcs.Repository{Root: path, Tool: tool}, nil
}
