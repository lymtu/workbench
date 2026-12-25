package desktop

import (
	"context"
	"encoding/binary"
	"errors"
	"io"
	"strconv"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func RegisterStreams(app *application.App, window application.Window, s *WorkspaceService) {
	app.HandleStream("terminal-input", func(c *application.StreamConn) {
		if c.Window() == window {
			s.input(c)
		}
	})
	app.HandleStream("terminal-output", func(c *application.StreamConn) {
		if c.Window() == window {
			s.output(c)
		}
	})
}

type stream interface {
	Context() context.Context
	ReceiveJSON(any) error
	Send([]byte) error
}

func (s *WorkspaceService) input(c stream) {
	var runID string
	for {
		var msg struct {
			RunID string `json:"runId"`
			Text  string `json:"text"`
		}
		if c.ReceiveJSON(&msg) != nil {
			return
		}
		if runID != "" && runID != msg.RunID {
			return
		}
		runID = msg.RunID
		if len(msg.Text) == 0 || len(msg.Text) > 16<<10 {
			return
		}
		session, err := s.sessions.Lookup(runID)
		if err != nil || session.Write(c.Context(), []byte(msg.Text)) != nil {
			return
		}
		if c.Send([]byte{1}) != nil {
			return
		}
	}
}

func (s *WorkspaceService) output(c stream) {
	var runID string
	var next uint64
	for {
		var msg struct {
			RunID  string `json:"runId"`
			Offset string `json:"offset"`
		}
		if c.ReceiveJSON(&msg) != nil {
			return
		}
		offset, err := strconv.ParseUint(msg.Offset, 10, 64)
		if err != nil {
			return
		}
		// 连接首包从最后消费的位置恢复，后续请求必须确认上一包。
		if runID != "" && (runID != msg.RunID || offset != next) {
			return
		}
		runID = msg.RunID
		session, err := s.sessions.Lookup(runID)
		if err != nil {
			return
		}
		start, data, err := session.Read(c.Context(), offset)
		if errors.Is(err, io.EOF) {
			// 先等回收完成，避免前端刚收到退出帧就关闭时被误判为忙碌。
			select {
			case <-session.Done():
			case <-c.Context().Done():
				return
			}
		} else if err != nil {
			return
		}
		frame := make([]byte, 8+len(data))
		binary.BigEndian.PutUint64(frame, start)
		copy(frame[8:], data)
		if c.Send(frame) != nil || len(data) == 0 {
			return
		}
		next = start + uint64(len(data))
	}
}
