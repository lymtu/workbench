package desktop

import (
	"context"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/wailsapp/wails/v3/pkg/icons"
	"github.com/wailsapp/wails/v3/pkg/services/dock"
)

type Windows struct {
	Main      *application.WebviewWindow
	Panel     *application.WebviewWindow
	app       *application.App
	dock      *dock.DockService
	mu        sync.Mutex
	listening bool
	pending   *application.CustomEvent
	activity  windowActivity
}

func mainWindowOptions() application.WebviewWindowOptions {
	return application.WebviewWindowOptions{
		Name:  "main",
		Title: "Workbench",
		URL:   "/",
		Mac:   application.MacWindow{TitleBar: application.MacTitleBarHiddenInset},
	}
}

func NewWindows(app *application.App) *Windows {
	w := &Windows{
		app:  app,
		dock: dock.New(),
		Main: app.Window.NewWithOptions(mainWindowOptions()),
		Panel: app.Window.NewWithOptions(application.WebviewWindowOptions{
			Name:            "tray",
			Title:           "Workbench 简览",
			URL:             "/#/tray",
			Hidden:          true,
			Frameless:       true,
			AlwaysOnTop:     true,
			HideOnFocusLost: true,
			DisableResize:   true,
			Width:           360, Height: 480,
		}),
	}
	for _, event := range []events.WindowEventType{
		events.Common.WindowFocus, events.Common.WindowLostFocus,
		events.Common.WindowMinimise, events.Common.WindowUnMinimise,
		events.Common.WindowShow, events.Common.WindowHide,
	} {
		w.Main.OnWindowEvent(event, func(*application.WindowEvent) {
			w.activity.observe(event, w.isActive)
			send(w.Main, "desktop:activity", nil)
		})
	}
	w.Main.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		e.Cancel()
		go w.hide()
	})
	w.Panel.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		e.Cancel()
		w.Panel.Hide()
	})
	// Wails 的默认行为会同时显示所有隐藏的窗口，包括简览。
	app.Event.RegisterApplicationEventHook(events.Mac.ApplicationShouldHandleReopen, func(e *application.ApplicationEvent) {
		e.Cancel()
		go w.Reopen()
	})
	w.installTray()
	return w
}

func (w *Windows) installTray() {
	tray := w.app.SystemTray.New().SetTemplateIcon(icons.SystrayMacTemplate).AttachWindow(w.Panel)
	tray.OnClick(func() {
		tray.ToggleWindow()
		if w.Panel.IsVisible() {
			send(w.Panel, "tray:show", nil)
		}
	})
	menu := w.app.Menu.New()
	toggle := menu.Add("隐藏主面板").OnClick(func(*application.Context) {
		if w.visible() {
			go w.hide()
		} else {
			go w.Reopen()
		}
	})
	menu.Add("设置…").OnClick(func(*application.Context) { go w.show("", true) })
	menu.AddSeparator()
	menu.Add("退出 Workbench").OnClick(func(*application.Context) { w.app.Quit() })
	tray.SetMenu(menu).OnRightClick(func() {
		w.Panel.Hide()
		label := "显示主面板"
		if w.visible() {
			label = "隐藏主面板"
		}
		toggle.SetLabel(label)
		tray.OpenMenu()
	})
}

type Activity struct {
	IsActive bool   `json:"active"`
	Epoch    uint64 `json:"epoch"`
}

type windowActivity struct {
	mu    sync.Mutex
	state Activity
}

// 失焦等事件到达时主窗口可能已恢复。先保留这次中断，即使前端错过非活动快照也能辨认恢复。
func (a *windowActivity) observe(event events.WindowEventType, isActive func() bool) Activity {
	a.mu.Lock()
	defer a.mu.Unlock()

	switch event {
	case events.Common.WindowLostFocus, events.Common.WindowMinimise, events.Common.WindowHide:
		a.state.IsActive = false
	default:
		active := isActive()
		if active && !a.state.IsActive {
			a.state.Epoch++
		}
		a.state.IsActive = active
	}
	return a.state
}

func (w *Windows) isActive() bool {
	return w.visible() && w.Main.IsFocused()
}

func (w *Windows) visible() bool {
	return w.Main.IsVisible() && !w.Main.IsMinimised()
}

func (w *Windows) fromMain(ctx context.Context) bool {
	return ctx.Value(application.WindowKey) == w.Main
}

// Dock 服务同步派发到 AppKit 主队列，显示和隐藏只能在后台串行执行。
func (w *Windows) hide() {
	w.mu.Lock()
	defer w.mu.Unlock()
	send(w.Main, "desktop:hide", nil)
	w.Main.Hide()
	w.dock.HideAppIcon()
}

func (w *Windows) Reopen() {
	w.show("", false)
}

func (w *Windows) show(id string, settings bool) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.Panel.Hide()
	w.dock.ShowAppIcon()
	if w.Main.IsMinimised() {
		w.Main.UnMinimise()
	}
	w.Main.Show().Focus()
	send(w.Main, "desktop:show", nil)
	switch {
	case settings:
		w.pending = &application.CustomEvent{Name: "desktop:settings"}
	case id != "":
		w.pending = &application.CustomEvent{Name: "desktop:open", Data: id}
	}
	w.deliver()
}

func (w *Windows) ready() {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.listening = true
	w.deliver()
}

func (w *Windows) deliver() {
	if w.listening && w.pending != nil {
		w.Main.DispatchWailsEvent(w.pending)
		w.pending = nil
	}
}

// Window.EmitEvent 仅标明发送者，仍会向所有 WebView 广播。
func send(window application.Window, name string, data any) {
	window.DispatchWailsEvent(&application.CustomEvent{Name: name, Data: data})
}

func (w *Windows) RequestFlush(id string) {
	send(w.Main, "workspace:flush", id)
}

func (w *Windows) FlushTimeout(id string) {
	send(w.Main, "workspace:flush-timeout", id)
	w.app.Dialog.Warning().SetTitle("已取消退出").SetMessage("等待保存工作区超时，请检查修改后重试。").Show()
}
