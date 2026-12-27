package main

import (
	"context"
	"embed"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"

	"workbench/internal/desktop"
	"workbench/internal/service"
	"workbench/internal/store"
	"workbench/internal/workbench"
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
	var windows *desktop.Windows
	started := make(chan struct{})
	app := application.New(application.Options{
		ShouldQuit: func() bool { return guard.ShouldQuit() },
		Name:       "Workbench",
		Assets:     application.AssetOptions{Handler: application.AssetFileServerFS(assets)},
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID: "com.lumtu.workbench",
			OnSecondInstanceLaunch: func(application.SecondInstanceData) {
				<-started
				windows.Reopen()
			},
		},
	})
	dir, err := os.UserConfigDir()
	if err != nil {
		return fmt.Errorf("查找应用数据目录失败: %w", err)
	}
	dataDir := filepath.Join(dir, "Workbench")
	db, err := store.Open(context.Background(), dataDir)
	if err != nil {
		return err
	}
	logs, err := workbench.OpenLogs(context.Background(), db, workbench.LogOptions{
		DataDir: dataDir,
		WriteWarning: func(err error) {
			app.Dialog.Warning().SetTitle("服务日志未完整保存").SetMessage(err.Error()).Show()
		},
		CleanupChanged: func(warning string) { app.Event.Emit("logs:warning", warning) },
	})
	if err != nil {
		db.Close()
		return err
	}
	closeResources := sync.OnceFunc(func() {
		logs.Close()
		if err := db.Close(); err != nil {
			log.Printf("关闭数据库失败: %v", err)
		}
	})
	defer closeResources()
	app.OnShutdown(closeResources)
	windows = desktop.NewWindows(app)
	window := windows.Main
	app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(*application.ApplicationEvent) {
		close(started)
	})
	chooseDirectory := func() (string, error) {
		return app.Dialog.OpenFile().AttachToWindow(window).
			CanChooseFiles(false).CanChooseDirectories(true).
			CanCreateDirectories(false).PromptForSingleSelection()
	}
	chooseFile := func() (string, error) {
		return app.Dialog.OpenFile().AttachToWindow(window).
			CanChooseFiles(true).CanChooseDirectories(false).
			ShowHiddenFiles(true).CanCreateDirectories(false).PromptForSingleSelection()
	}
	guard = desktop.NewQuitGuard(windows.RequestFlush, windows.FlushTimeout, app.Quit)
	confirm := func(ctx context.Context, prompt desktop.Prompt) bool {
		answer := make(chan bool, 1)
		dialog := app.Dialog.Warning().SetTitle(prompt.Title).SetMessage(prompt.Message)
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
		desktop.Options{
			ChooseFile: chooseFile,
			Logs:       logs,
			Windows:    windows,
			Changed:    func(c service.Change) { app.Event.Emit("service:changed", c) },
			Warning:    warning,
		},
	)
	desktop.RegisterStreams(app, window, bridge)
	app.RegisterService(application.NewService(bridge))
	return app.Run()
}
