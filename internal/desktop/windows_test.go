package desktop

import (
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func TestMainWindowNativeControls(t *testing.T) {
	options := mainWindowOptions()
	if options.Frameless || options.Mac.TitleBar.Hide {
		t.Fatal("main window must keep native window controls")
	}
	if options.Mac.TitleBar != application.MacTitleBarHiddenInset {
		t.Errorf("expected inset controls for the top bar, got %+v", options.Mac.TitleBar)
	}
	if options.Mac.InvisibleTitleBarHeight != 0 {
		t.Error("native drag area would intercept interactive top bar controls")
	}
}
