package desktop

import (
	"context"
	"crypto/rand"
	"sync"
	"time"
)

type QuitGuard struct {
	mu      sync.Mutex
	isReady bool
	canQuit bool
	pending string
	timer   *time.Timer
	request func(string)
	timeout func(string)
	quit    func()
}

func NewQuitGuard(request, timeout func(string), quit func()) *QuitGuard {
	return &QuitGuard{request: request, timeout: timeout, quit: quit}
}

// ShouldQuit 在系统主线程上同步作答，保存请求和再次退出都必须异步执行。
func (g *QuitGuard) ShouldQuit() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if !g.isReady || g.canQuit {
		return true
	}
	if g.pending == "" {
		id := rand.Text()
		g.pending = id
		g.timer = time.AfterFunc(10*time.Second, func() { g.expire(id) })
		go g.request(id)
	}
	return false
}

func (g *QuitGuard) ready() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.isReady && !g.canQuit
}

func (g *QuitGuard) expire(id string) {
	g.mu.Lock()
	if id != g.pending || g.timer == nil {
		g.mu.Unlock()
		return
	}
	g.pending = ""
	g.timer = nil
	g.mu.Unlock()
	g.timeout(id)
}

// Ready 在主窗口注册保存监听之后、允许编辑之前调用。
func (s *WorkspaceService) Ready() {
	s.guard.mu.Lock()
	defer s.guard.mu.Unlock()
	s.guard.isReady = true
}

// FinishFlush 只接受当前退出请求，拒绝超时、重复或过期的确认。
func (s *WorkspaceService) FinishFlush(ctx context.Context, id string, success bool) (bool, error) {
	g := s.guard
	g.mu.Lock()
	valid := id != "" && id == g.pending
	if !valid || g.timer == nil {
		g.mu.Unlock()
		return false, nil
	}
	// 保存超时只约束前端回执。确认期间仍保留请求，防止重复退出。
	g.timer.Stop()
	g.timer = nil
	if !success {
		g.pending = ""
		g.mu.Unlock()
		return true, nil
	}
	g.mu.Unlock()
	ok, err := s.stopForQuit(ctx)
	g.mu.Lock()
	g.pending = ""
	g.canQuit = ok
	g.mu.Unlock()
	if ok {
		go g.quit()
	}
	return ok, err
}
