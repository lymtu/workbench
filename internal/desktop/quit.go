package desktop

import (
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

func (g *QuitGuard) expire(id string) {
	if g.finish(id, false) {
		g.timeout(id)
	}
}

func (g *QuitGuard) finish(id string, success bool) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if id == "" || id != g.pending {
		return false
	}
	g.timer.Stop()
	g.pending = ""
	g.canQuit = success
	if success {
		go g.quit()
	}
	return true
}

// Ready 在主窗口注册保存监听之后、允许编辑之前调用。
func (s *WorkspaceService) Ready() {
	s.guard.mu.Lock()
	defer s.guard.mu.Unlock()
	s.guard.isReady = true
}

// FinishFlush 只接受当前退出请求，拒绝超时、重复或过期的确认。
func (s *WorkspaceService) FinishFlush(id string, success bool) bool {
	return s.guard.finish(id, success)
}
