import { useLayoutEffect } from "react";
import { ArrowLeft, SquareTerminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Editors } from "./useExitFlush";
import { LogFields, useLogLimits } from "./LogSettings";
import { WorkspaceService } from "../../../bindings/workbench/internal/desktop";
import { useManualSave, useShellDraft } from "./useConfig";
import { PathField } from "./PathField";

export function useAppShell(editors: Editors) {
  const writer = useManualSave();
  const shell = useShellDraft(writer, WorkspaceService.AppShell);
  const limits = useLogLimits(writer);
  const dirty = shell.dirty || limits.dirty;
  const invalid = !!(shell.invalid || limits.invalid);

  function save() {
    if (!dirty || invalid) return Promise.resolve(false);
    return writer.run(async () => {
      const result = await WorkspaceService.SaveAppSettings({
        appShell:
          shell.dirty && shell.saved
            ? { version: shell.saved.version, shell: shell.draft }
            : null,
        logLimits:
          limits.dirty && limits.saved
            ? { version: limits.saved.version, ...limits.draft }
            : null,
      });
      // 全部校验通过后再一起更新，未提交项保留独立读取的结果。
      shell.verify(result.appShell);
      limits.verify(result.logLimits);
      shell.accept(result.appShell);
      limits.accept(result.logLimits);
    });
  }

  useLayoutEffect(() => {
    editors.set("app", {
      name: "应用设置",
      flush: () => writer.flush(dirty),
    });
    return () => {
      editors.delete("app");
    };
  }, [editors, writer.flush, dirty]);
  return {
    shell,
    limits,
    dirty,
    invalid,
    save,
    saving: writer.saving,
    error: writer.error,
  };
}

export function Settings({
  settings,
  disabled,
  back,
  exitError,
}: {
  settings: ReturnType<typeof useAppShell>;
  disabled: boolean;
  back: () => void;
  exitError: string;
}) {
  const { shell, limits, saving, dirty, invalid } = settings;
  const busy = disabled || saving;
  return (
    <main className="flex flex-col flex-1 min-w-0">
      <header className="window-bar bar pl-[40px] bg-panel gap-3">
        <Button variant="ghost" size="sm" onClick={back}>
          <ArrowLeft />
          返回工作区
        </Button>
      </header>
      {exitError && (
        <div role="alert" className="text-danger px-5 py-2 border-b">
          {exitError}
        </div>
      )}
      <div className="flex-1 overflow-auto">
        <div className="mx-auto max-w-3xl px-[6%] py-9">
          <h1 className="font-semibold text-xl mb-8">应用设置</h1>
          <section>
            <h2 className="flex items-center gap-2 font-semibold mb-4">
              <SquareTerminal size={16} />
              应用默认 Shell
            </h2>
            <PathField
              label="应用默认 Shell"
              value={shell.draft}
              disabled={!shell.ready || busy}
              onChange={shell.edit}
              placeholder="使用系统默认 Shell"
            />
            <p className="text-muted text-xs mt-2">
              适用于未指定 Shell 的工作区，下次启动生效。留空使用工作台进程的
              SHELL，未设置时使用 /bin/zsh。
            </p>
            {shell.error && (
              <div role="alert" className="text-danger break-all mt-2">
                {shell.error}{" "}
                {!shell.ready && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={shell.load}
                  >
                    重试
                  </Button>
                )}
              </div>
            )}
          </section>
          <LogFields limits={limits} disabled={busy} />
        </div>
      </div>
      <footer className="border-t bg-panel">
        <div className="mx-auto max-w-3xl flex items-center gap-2 px-[6%] py-3">
          {settings.error && (
            <p role="alert" className="text-danger text-xs break-all">
              {settings.error}
            </p>
          )}
          <span role="status" className="text-xs text-muted mr-auto">
            {saving ? "正在保存…" : dirty ? "有未保存的更改" : ""}
          </span>
          <Button
            variant="outline"
            disabled={busy || !dirty}
            onClick={() => {
              shell.reset();
              limits.reset();
            }}
          >
            取消
          </Button>
          <Button
            disabled={busy || !dirty || invalid}
            onClick={() => {
              void settings.save();
            }}
          >
            保存
          </Button>
        </div>
      </footer>
    </main>
  );
}
