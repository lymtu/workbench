package desktop

import (
	"context"
	"errors"
	"fmt"
)

type Terminal struct {
	RunID string `json:"runId"`
	Title string `json:"title"`
}

func (s *WorkspaceService) OpenTerminal(ctx context.Context, id, target string) (Terminal, error) {
	if !s.guard.ready() {
		return Terminal{}, errors.New("工作台尚未就绪或正在退出")
	}
	session, err := s.sessions.Open(ctx, id, target)
	if err != nil {
		return Terminal{}, err
	}
	return Terminal{RunID: session.ID(), Title: session.Title()}, nil
}

func (s *WorkspaceService) ResizeTerminal(runID string, rows, cols int, redraw bool) error {
	session, err := s.sessions.Lookup(runID)
	if err != nil {
		return err
	}
	if redraw {
		// 先改变尺寸再复原，以便同尺寸下也能触发前台程序重绘。
		if cols <= 0 || cols > 65535 {
			return errors.New("终端列数无效")
		}
		temporary := cols - 1
		if temporary == 0 {
			temporary = 2
		}
		if err := session.Resize(temporary, rows); err != nil {
			return err
		}
	}
	return session.Resize(cols, rows)
}

func (s *WorkspaceService) CloseTerminal(ctx context.Context, id, target, runID string) (bool, error) {
	return s.sessions.Close(
		ctx,
		id,
		target,
		runID,
		func() bool {
			return s.confirm(ctx, Prompt{
				Title:   "关闭终端？",
				Message: "终端中可能仍有任务在运行，关闭将停止该会话。",
				Action:  "停止并关闭",
				Cancel:  "取消",
			})
		},
	)
}

func (s *WorkspaceService) RemovalTasks(id string) ([]Terminal, error) {
	if id == "" {
		return nil, errors.New("工作区标识为空")
	}
	running := s.sessions.Running(id)
	list := make([]Terminal, len(running))
	for i, session := range running {
		list[i] = Terminal{RunID: session.ID(), Title: session.Title()}
	}
	return list, nil
}

type Prompt struct {
	Title   string
	Message string
	Action  string
	Cancel  string
}

func (s *WorkspaceService) stopForQuit(ctx context.Context) (bool, error) {
	active := s.sessions.Running("")
	ids := make([]string, len(active))
	for i, session := range active {
		ids[i] = session.ID()
	}
	if len(ids) > 0 {
		ok := s.confirm(ctx, Prompt{
			Title:   "退出 Workbench？",
			Message: fmt.Sprintf("所有工作区中仍有 %d 个终端会话在运行。", len(ids)),
			Action:  "停止全部并退出", Cancel: "取消退出",
		})
		if !ok {
			return false, nil
		}
	}
	if err := s.sessions.Quit(ctx, ids); err != nil {
		return false, err
	}
	return true, nil
}
