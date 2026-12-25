package vcs

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
)

const (
	maxCommits  = 5000
	workingID   = "working"
	gitTemplate = "--format=%x00%H%x00%P%x00%D%x00%aI%x00%an%x00%s"
	jjTemplate  = `"\0" ++ json({
 "id"=>commit_id, "changeID"=>change_id, "parents"=>parents.map(|p|p.commit_id()),
 "title"=>description.first_line(), "author"=>author.name(), "time"=>author.timestamp(),
 "refs"=>stringify(bookmarks), "working"=>current_working_copy
 }) ++ "\n"`
)

type History struct {
	Rows        []Row `json:"rows"`
	IsTruncated bool  `json:"truncated"`
}

type Row struct {
	Graph  string  `json:"graph"`
	Commit *Commit `json:"commit"`
}

type Commit struct {
	ID        string   `json:"id"`
	ChangeID  string   `json:"changeID"`
	Parents   []string `json:"parents"`
	Refs      string   `json:"refs"`
	Title     string   `json:"title"`
	Author    string   `json:"author"`
	Time      string   `json:"time"`
	IsWorking bool     `json:"working"`
}

func (r Repository) History(ctx context.Context, all bool) (History, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	if err := r.checkRoot(ctx); err != nil {
		return History{}, err
	}
	h := History{Rows: []Row{}}
	limit := strconv.Itoa(maxCommits + 1)
	args := []string{"log", "-n", limit}
	if r.Tool == "git" {
		working, err := r.gitWorking(ctx)
		if err != nil {
			return History{}, err
		}
		h.Rows = append(h.Rows, Row{Graph: "● ", Commit: working})
		args = append(
			args,
			"--graph",
			"--decorate=short",
			"--no-notes",
			"--no-color",
			gitTemplate,
		)
		if all {
			args = append(args, "--all")
		} else if len(working.Parents) == 0 {
			return h, nil
		} else {
			args = append(args, working.Parents[0])
		}
		args = append(args, "--")
	} else {
		args = append(args, "-T", jjTemplate)
		if all {
			args = append(args, "-r", "::")
		}
	}
	out, err := r.run(ctx, args...)
	if err != nil {
		return History{}, err
	}
	if err := h.readGraph(out, r.Tool); err != nil {
		return History{}, err
	}
	return h, nil
}

func (r Repository) gitWorking(ctx context.Context) (*Commit, error) {
	args := []string{"status", "--porcelain=v2", "--branch", "--no-ahead-behind", "--untracked-files=no", "-z"}
	out, err := r.run(ctx, args...)
	if err != nil {
		return nil, err
	}
	working := &Commit{ID: workingID, Title: "未提交的更改", IsWorking: true, Parents: []string{}}
	var hasHead bool
	for line := range strings.SplitSeq(out, "\x00") {
		if !strings.HasPrefix(line, "# ") {
			break
		}
		if id, ok := strings.CutPrefix(line, "# branch.oid "); ok {
			hasHead = true
			if id == "(initial)" {
				continue
			}
			if !validID(id) {
				return nil, errors.New("无法识别工作区提交")
			}
			working.Parents = append(working.Parents, id)
		}
		if ref, ok := strings.CutPrefix(line, "# branch.head "); ok {
			working.Refs = ref
		}
	}
	if !hasHead {
		return nil, errors.New("未找到工作区提交信息")
	}
	return working, nil
}

// NUL 将原生图线与结构化记录分开。连接行和省略节点不关联提交。
func (h *History) readGraph(out, tool string) error {
	var count int
	for line := range strings.Lines(out) {
		if len(h.Rows) >= maxCommits*20 {
			return errLimit
		}
		line = strings.TrimSuffix(line, "\n")
		graph, data, ok := strings.Cut(line, "\x00")
		row := Row{Graph: graph}
		if ok {
			if count == maxCommits {
				h.IsTruncated = true
				break
			}
			c, err := parseCommit(data, tool)
			if err != nil {
				return err
			}
			row.Commit = c
			count++
		}
		h.Rows = append(h.Rows, row)
	}
	if count == 0 && out != "" {
		return errors.New("无法识别历史记录")
	}
	return nil
}

func parseCommit(data, tool string) (*Commit, error) {
	var c Commit
	if tool == "jj" {
		if err := json.Unmarshal([]byte(data), &c); err != nil {
			return nil, fmt.Errorf("解析 jj 历史失败: %w", err)
		}
	} else {
		fields := strings.SplitN(data, "\x00", 6)
		if len(fields) != 6 {
			return nil, errors.New("无法识别 git 历史记录")
		}
		c.ID = fields[0]
		c.Parents = strings.Fields(fields[1])
		c.Refs = fields[2]
		c.Time = fields[3]
		c.Author = fields[4]
		c.Title = fields[5]
	}
	if !validID(c.ID) {
		return nil, errors.New("无法识别提交标识")
	}
	for _, id := range c.Parents {
		if !validID(id) {
			return nil, errors.New("无法识别父提交标识")
		}
	}
	return &c, nil
}

func validID(id string) bool {
	if len(id) != 40 && len(id) != 64 {
		return false
	}
	_, err := hex.DecodeString(id)
	return err == nil && id == strings.ToLower(id)
}
