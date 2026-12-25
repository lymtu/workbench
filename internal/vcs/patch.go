package vcs

import (
	"context"
	"errors"
	"fmt"
	"os"
	"slices"
	"strings"
	"unicode/utf8"
)

type Patch struct {
	Text   string `json:"text"`
	Reason string `json:"reason"`
}

func (r Repository) Patch(ctx context.Context, id string, file File) (Patch, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	if !file.valid() {
		return Patch{}, errors.New("无效的文件路径")
	}
	files, err := r.Files(ctx, id)
	if err != nil {
		return Patch{}, err
	}
	if !slices.Contains(files, file) {
		return Patch{}, errors.New("变更文件已失效，请刷新")
	}
	args := []string{}
	if r.Tool == "git" {
		switch file.Stage {
		case "untracked", "unstaged", "conflict":
			reason, err := r.checkWorkingFile(file)
			if reason != "" || err != nil {
				return Patch{Reason: reason}, err
			}
		}
		args = gitPatch(id, file)
	} else {
		args = append(
			jjDiff(id),
			"--git",
			"--",
			jjPath(file.Path),
		)
	}
	out, err := r.output(ctx, maxPatch, args)
	if errors.Is(err, errLimit) {
		return Patch{Reason: "差异超过 1 MiB，无法预览"}, nil
	}
	if err != nil {
		return Patch{}, err
	}
	if out == "" {
		return Patch{Reason: "没有可显示的文本差异"}, nil
	}
	if !utf8.ValidString(out) || strings.Contains(out, "\nBinary files ") {
		return Patch{Reason: "二进制或非 UTF-8 文件，无法预览"}, nil
	}
	if strings.Contains(out, "\ndiff --git ") {
		return Patch{Reason: "该路径包含多个文件变更，无法单独预览"}, nil
	}
	return Patch{Text: out}, nil
}

func (r Repository) checkWorkingFile(f File) (string, error) {
	if f.Status == "D" {
		return "", nil
	}
	dir, err := os.OpenRoot(r.Root)
	if err != nil {
		return "", fmt.Errorf("打开工作区失败: %w", err)
	}
	defer dir.Close()
	info, err := dir.Lstat(f.Path)
	if f.Stage == "conflict" && errors.Is(err, os.ErrNotExist) {
		return "冲突文件已删除，无法预览", nil
	}
	if err != nil {
		return "", fmt.Errorf("查看文件失败: %w", err)
	}
	if !info.Mode().IsRegular() {
		return "不预览符号链接、目录或特殊文件", nil
	}
	if info.Size() > maxOutput {
		return "工作区文件超过 8 MiB，无法预览", nil
	}
	return "", nil
}

func gitPatch(id string, f File) []string {
	args := []string{"diff"}
	switch f.Stage {
	case "":
		args = append(gitShow(), id+"^{commit}")
	case "staged":
		args = append(args, "--cached")
	case "conflict":
		args = append(args, "--ours", "--diff-filter=M")
	case "untracked":
		args = append(args, "--no-index")
	}
	args = append(
		args,
		"--no-ext-diff",
		"--no-textconv",
		"--no-color",
		"--find-renames",
		"--patch",
		"--",
	)
	if f.Stage == "untracked" {
		path := f.Path
		// --no-index 把单个短横线解释为标准输入。
		if path == "-" {
			path = "./-"
		}
		return append(args, os.DevNull, path)
	}
	if f.Status == "R" {
		args = append(args, f.OldPath)
	}
	return append(args, f.Path)
}

// jj 不支持 Go 的 Unicode 转义，保留路径原文，只转义双引号和反斜杠。
func jjPath(path string) string {
	path = strings.ReplaceAll(path, `\`, `\\`)
	return `root-file:"` + strings.ReplaceAll(path, `"`, `\"`) + `"`
}
