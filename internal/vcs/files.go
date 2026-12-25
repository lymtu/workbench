package vcs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"unicode/utf8"
)

const (
	maxFiles = 50000
	jjFiles  = `json({"path"=>path,"oldPath"=>source.path(),"status"=>status_char}) ++ "\n"`
)

type File struct {
	Path    string `json:"path"`
	OldPath string `json:"oldPath"`
	Status  string `json:"status"`
	Stage   string `json:"stage"`
}

func (r Repository) Files(ctx context.Context, id string) ([]File, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	isWorking := r.Tool == "git" && id == workingID
	if !isWorking && !validID(id) {
		return nil, errors.New("无效的提交标识")
	}
	if err := r.checkRoot(ctx); err != nil {
		return nil, err
	}
	if r.Tool == "jj" {
		args := append(jjDiff(id), "-T", jjFiles)
		out, err := r.run(ctx, args...)
		if err != nil {
			return nil, err
		}
		// jj diff 对空提交和未匹配到提交的 revset 均返回空输出。
		if out == "" {
			query := []string{"--ignore-working-copy", "log", "--no-graph", "-r", jjCommit(id), "-T", "commit_id"}
			actual, err := r.run(ctx, query...)
			if err != nil {
				return nil, err
			}
			if actual != id {
				return nil, errors.New("未找到所选的 jj 提交，请刷新历史")
			}
		}
		return parseJJFiles(out)
	}
	args := []string{"status", "--porcelain=v1", "-z", "--untracked-files=all", "--find-renames"}
	if !isWorking {
		args = append(
			gitShow(),
			"--name-status",
			"-z",
			id+"^{commit}",
			"--",
		)
	}
	out, err := r.run(ctx, args...)
	if err != nil {
		return nil, err
	}
	return parseGitFiles(out, isWorking)
}

func jjCommit(id string) string {
	return "commit_id(" + id + ")"
}

func jjDiff(id string) []string {
	return []string{"--ignore-working-copy", "diff", "-r", jjCommit(id)}
}

func gitShow() []string {
	return []string{
		"show", "--format=", "--first-parent", "--root", "--no-notes", "--no-show-signature",
		"--no-ext-diff", "--no-textconv", "--no-color", "--find-renames",
	}
}

func parseJJFiles(out string) ([]File, error) {
	files := []File{}
	for line := range strings.Lines(out) {
		if len(files) >= maxFiles {
			return nil, errLimit
		}
		var f File
		if err := json.Unmarshal([]byte(line), &f); err != nil {
			return nil, fmt.Errorf("解析 jj 变更失败: %w", err)
		}
		if f.OldPath == f.Path {
			f.OldPath = ""
		}
		if !f.valid() {
			return nil, errors.New("无效的 jj 变更路径")
		}
		files = append(files, f)
	}
	return files, nil
}

func (f File) valid() bool {
	if f.OldPath != "" && !validPath(f.OldPath) {
		return false
	}
	return validPath(f.Path) && len(f.Status) == 1
}

func validPath(path string) bool {
	if !filepath.IsLocal(path) || filepath.Clean(path) != path {
		return false
	}
	if path == "." || !utf8.ValidString(path) {
		return false
	}
	return !strings.ContainsRune(path, 0)
}

func parseGitFiles(out string, working bool) ([]File, error) {
	files := []File{}
	for out != "" {
		token, rest, ok := strings.Cut(out, "\x00")
		if !ok || token == "" {
			return nil, errors.New("无法识别 git 变更记录")
		}
		out = rest
		var f File
		var xy string
		if working {
			if len(token) < 4 || token[2] != ' ' {
				return nil, errors.New("无法识别工作区变更记录")
			}
			xy = token[:2]
			f.Path = token[3:]
			// Git 将未跟踪的嵌套仓库表示成一个以 / 结尾的目录。
			if xy == "??" {
				f.Path = strings.TrimSuffix(f.Path, "/")
			}
			if strings.ContainsAny(xy, "RC") {
				f.OldPath, out, _ = strings.Cut(out, "\x00")
			}
			f.Status = xy[:1]
		} else {
			f.Status = token[:1]
			if f.Status == "R" || f.Status == "C" {
				f.OldPath, out, _ = strings.Cut(out, "\x00")
			}
			f.Path, out, _ = strings.Cut(out, "\x00")
		}
		if !f.valid() {
			return nil, errors.New("无效或非 UTF-8 的 git 变更路径")
		}
		files = appendGitFile(files, f, xy)
		if len(files) > maxFiles {
			return nil, errLimit
		}
	}
	return files, nil
}

// 同一路径可以同时有两份独立差异，分别对应暂存区和工作树。
func appendGitFile(files []File, f File, xy string) []File {
	switch xy {
	case "":
		return append(files, f)
	case "??":
		f.Stage = "untracked"
		return append(files, f)
	case "DD", "AU", "UD", "UA", "DU", "AA", "UU":
		f.Status = "U"
		f.Stage = "conflict"
		return append(files, f)
	}
	if xy[0] != ' ' {
		f.Stage = "staged"
		files = append(files, f)
	}
	if xy[1] != ' ' {
		f.Stage = "unstaged"
		f.Status = xy[1:]
		if f.Status != "R" && f.Status != "C" {
			f.OldPath = ""
		}
		files = append(files, f)
	}
	return files
}
