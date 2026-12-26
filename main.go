package main

import (
	"context"
	"embed"
	"fmt"
	"log"
	"os"
	"path/filepath"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"

	"workbench/internal/desktop"
	"workbench/internal/service"
	"workbench/internal/store"
	"workbench/internal/workspace"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	var guard *desktop.QuitGuard
	app := application.New(application.Options{
		ShouldQuit: func() bool { return guard.ShouldQuit() },
		Name:       "Workbench",
		Assets:     application.AssetOptions{Handler: application.AssetFileServerFS(assets)},
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID: "com.lumtu.workbench",
			OnSecondInstanceLaunch: func(application.SecondInstanceData) {
				window, ok := application.Get().Window.GetByName("main")
				if !ok {
					return
				}
				if window.IsMinimised() {
					window.UnMinimise()
				}
				window.Show()
				window.Focus()
			},
		},
	})
	dir, err := os.UserConfigDir()
	if err != nil {
		return fmt.Errorf("查找应用数据目录失败: %w", err)
	}
	db, err := store.Open(context.Background(), filepath.Join(dir, "Workbench"))
	if err != nil {
		return err
	}
	defer db.Close()
	window := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:  "main",
		Title: "Workbench",
		URL:   "/",
	})
	chooseDirectory := func() (string, error) {
		return app.Dialog.OpenFile().AttachToWindow(window).
			CanChooseFiles(false).CanChooseDirectories(true).
			CanCreateDirectories(false).PromptForSingleSelection()
	}
	guard = desktop.NewQuitGuard(
		func(id string) { window.EmitEvent("workspace:flush", id) },
		func(id string) {
			window.EmitEvent("workspace:flush-timeout", id)
			app.Dialog.Warning().SetTitle("已取消退出").SetMessage("等待保存工作区超时，请检查修改后重试。").Show()
		},
		app.Quit,
	)
	window.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if !guard.ShouldQuit() {
			e.Cancel()
		}
	})
	confirm := func(ctx context.Context, prompt desktop.Prompt) bool {
		answer := make(chan bool, 1)
		dialog := app.Dialog.Warning().AttachToWindow(window).SetTitle(prompt.Title).SetMessage(prompt.Message)
		dialog.AddButton(prompt.Action).OnClick(func() { answer <- true })
		dialog.AddButton(prompt.Cancel).SetAsDefault().SetAsCancel().OnClick(func() { answer <- false })
		dialog.Show()
		select {
		case ok := <-answer:
			return ok
		case <-ctx.Done():
			return false
		}
	}
	registry := workspace.New(db)
	warning := func(err error) {
		app.Dialog.Warning().SetTitle("部分钥匙串项目清理失败").SetMessage(err.Error()).Show()
	}
	if err := registry.CleanupSecrets(context.Background()); err != nil {
		app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(*application.ApplicationEvent) {
			warning(err)
		})
	}
	bridge := desktop.New(
		registry,
		chooseDirectory,
		guard,
		confirm,
		desktop.Notifications{
			Changed: func(c service.Change) { window.EmitEvent("service:changed", c) },
			Warning: warning,
		},
	)
	desktop.RegisterStreams(app, window, bridge)
	app.RegisterService(application.NewService(bridge))
	return app.Run()
}
