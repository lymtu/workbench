import { useLayoutEffect } from "react";
import { ArrowLeft, SquareTerminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Editors } from "./useExitFlush";
import { LogFields, useLogLimits } from "./LogSettings";
import { useConfig } from "./useConfig";
import { PathField } from "./PathField";

export function useAppShell(editors: Editors) {
  const shell = useConfig(null, true);
  const limits = useLogLimits(editors);
  useLayoutEffect(() => {
    editors.set("app", {
      name: "应用默认 Shell",
      flush: shell.flush,
    });
    return () => {
      editors.delete("app");
    };
  }, [editors, shell.flush]);
  return { ...shell, limits, dirty: shell.dirty || limits.dirty };
}

export function Settings({
  shell,
  disabled,
  back,
  exitError,
}: {
  shell: ReturnType<typeof useAppShell>;
  disabled: boolean;
  back: () => void;
  exitError: string;
}) {
  const { limits } = shell;
  const saving = shell.saving || limits.saving;
  const busy = disabled || saving;
  const invalid =
    (shell.draft && !shell.draft.startsWith("/")) || limits.invalid;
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
          <span role="status" className="text-xs text-muted mr-auto">
            {saving ? "正在保存…" : shell.dirty ? "有未保存的更改" : ""}
          </span>
          <Button
            variant="outline"
            disabled={busy || !shell.dirty}
            onClick={() => {
              shell.reset();
              limits.reset();
            }}
          >
            取消
          </Button>
          <Button
            disabled={busy || !shell.dirty || !!invalid}
            onClick={() => {
              void shell.save();
              void limits.save();
            }}
          >
            保存
          </Button>
        </div>
      </footer>
    </main>
  );
}
