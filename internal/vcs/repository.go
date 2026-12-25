// Package vcs 通过本机 Git 和 jj 读取工作区的版本历史。
package vcs

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

const (
	queryTimeout = 15 * time.Second
	maxOutput    = 8 << 20
	maxPatch     = 1 << 20
)

type Repository struct {
	Root string
	Tool string
}

type Tools struct {
	Git bool `json:"git"`
	JJ  bool `json:"jj"`
}

// Detect 只识别根目录标记。真正查询时才启动选中的工具核对根目录。
func Detect(root string) (Tools, error) {
	if !filepath.IsAbs(root) {
		return Tools{}, errors.New("工作区必须使用绝对路径")
	}
	info, err := os.Stat(root)
	if err != nil {
		return Tools{}, fmt.Errorf("读取工作区失败: %w", err)
	}
	if !info.IsDir() {
		return Tools{}, errors.New("工作区不是目录")
	}
	var tools Tools
	for _, name := range []string{".git", ".jj"} {
		marker, err := os.Lstat(filepath.Join(root, name))
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return Tools{}, fmt.Errorf("读取仓库标记失败: %w", err)
		}
		if name == ".git" {
			tools.Git = marker.IsDir() || marker.Mode().IsRegular()
		} else {
			tools.JJ = marker.IsDir()
		}
	}
	return tools, nil
}

func (r Repository) checkRoot(ctx context.Context) error {
	tools, err := Detect(r.Root)
	if err != nil {
		return err
	}
	args := []string{}
	switch {
	case r.Tool == "git" && tools.Git:
		args = []string{"rev-parse", "--show-toplevel"}
	case r.Tool == "jj" && tools.JJ:
		args = []string{"--ignore-working-copy", "workspace", "root"}
	default:
		return errors.New("工作区根目录没有所选仓库")
	}
	out, err := r.run(ctx, args...)
	if err != nil {
		return err
	}
	root := strings.TrimSuffix(out, "\n")
	if !filepath.IsAbs(root) {
		return errors.New("无法识别仓库根目录")
	}
	actual, err := os.Stat(root)
	if err != nil {
		return fmt.Errorf("读取仓库根目录失败: %w", err)
	}
	expected, err := os.Stat(r.Root)
	if err != nil {
		return fmt.Errorf("读取工作区失败: %w", err)
	}
	if !os.SameFile(actual, expected) {
		return errors.New("仓库根目录与工作区不一致")
	}
	return nil
}

var errLimit = errors.New("版本查询输出超过上限")

type limitedOutput struct {
	data        bytes.Buffer
	limit       int
	hasExceeded bool
}

func (w *limitedOutput) Write(p []byte) (int, error) {
	if len(p) > w.limit-w.data.Len() {
		w.hasExceeded = true
		return 0, errLimit
	}
	return w.data.Write(p)
}

func (r Repository) run(ctx context.Context, args ...string) (string, error) {
	return r.output(ctx, maxOutput, args)
}

func (r Repository) output(ctx context.Context, limit int, args []string) (string, error) {
	options := []string{}
	switch r.Tool {
	case "git":
		options = []string{
			"--no-pager", "--no-optional-locks", "--literal-pathspecs",
			"-c", "core.fsmonitor=false", "-c", "color.ui=false", "-c", "log.showSignature=false",
			"-c", "diff.submodule=short", "-c", "diff.noprefix=false", "-c", "diff.mnemonicPrefix=false",
		}
	case "jj":
		options = []string{"--no-pager", "--color=never", "--config", "ui.log-word-wrap=false"}
	default:
		return "", errors.New("不支持的版本工具")
	}
	cmd := exec.CommandContext(ctx, r.Tool, append(options, args...)...)
	cmd.Dir = r.Root
	cmd.WaitDelay = time.Second
	// 不继承启动 Workbench 的仓库定位参数，也不弹出凭据窗口。
	cmd.Env = []string{}
	for _, entry := range os.Environ() {
		key, _, _ := strings.Cut(entry, "=")
		switch key {
		case "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY",
			"GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_PREFIX", "GIT_CONFIG_COUNT",
			"GIT_CONFIG_PARAMETERS", "GIT_EXTERNAL_DIFF", "GIT_DIFF_OPTS", "GIT_GLOB_PATHSPECS",
			"GIT_ICASE_PATHSPECS", "GIT_NOGLOB_PATHSPECS", "JJ_WORKSPACE", "JJ_REPO":
			continue
		}
		cmd.Env = append(cmd.Env, entry)
	}
	cmd.Env = append(
		cmd.Env,
		"LC_ALL=C",
		"GIT_TERMINAL_PROMPT=0",
		"GIT_ASKPASS=/usr/bin/false",
		"SSH_ASKPASS=/usr/bin/false",
		"GIT_NO_LAZY_FETCH=1",
	)
	stdout := &limitedOutput{limit: limit}
	stderr := &limitedOutput{limit: 8192}
	cmd.Stdout = stdout
	cmd.Stderr = stderr
	err := cmd.Run()
	if ctx.Err() != nil {
		return "", fmt.Errorf("%s 查询中断: %w", r.Tool, ctx.Err())
	}
	if stderr.hasExceeded {
		return "", fmt.Errorf("%s 标准错误输出超过 8 KiB", r.Tool)
	}
	if stdout.hasExceeded {
		return "", errLimit
	}
	if err != nil {
		// --no-index 用退出码 1 表示文件不同。
		var exit *exec.ExitError
		isDifferent := len(args) > 1 && args[1] == "--no-index"
		if isDifferent && errors.As(err, &exit) {
			if exit.ExitCode() == 1 {
				return stdout.data.String(), nil
			}
		}
		return "", fmt.Errorf(
			"%s 查询失败: %w %s",
			r.Tool,
			err,
			strings.TrimSpace(stderr.data.String()),
		)
	}
	return stdout.data.String(), nil
}
