package main

import (
	"context"
	"embed"
	"fmt"
	"log"
	"os"
	"path/filepath"

	"github.com/wailsapp/wails/v3/pkg/application"

	"workbench/internal/desktop"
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
	app := application.New(application.Options{
		Name:   "Workbench",
		Assets: application.AssetOptions{Handler: application.AssetFileServerFS(assets)},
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
	app.RegisterService(application.NewService(desktop.New(workspace.New(db), chooseDirectory)))
	return app.Run()
}
