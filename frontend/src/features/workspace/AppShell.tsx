import { useLayoutEffect } from "react";
import type { Editors } from "./useExitFlush";
import { useConfig } from "./useConfig";

export function useAppShell(editors: Editors) {
  const shell = useConfig(null, true);
  useLayoutEffect(() => {
    editors.set("app", { name: "应用默认 Shell", flush: shell.flush });
    return () => {
      editors.delete("app");
    };
  }, [editors, shell.flush]);
  return shell;
}
export function AppShell({
  shell,
  disabled,
}: {
  shell: ReturnType<typeof useAppShell>;
  disabled: boolean;
}) {
  return (
    <details className="mt-4">
      <summary className="cursor-pointer text-muted">
        应用设置 · 默认 Shell{" "}
        {shell.error && <span className="text-danger">请检查配置</span>}
      </summary>
      <label className="block mt-3">
        应用默认 Shell
        <input
          className="field mt-1"
          placeholder="工作台进程的 SHELL，空时使用 /bin/zsh"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          value={shell.draft}
          disabled={!shell.ready || disabled}
          onChange={(e) => shell.edit(e.target.value)}
          onBlur={shell.flush}
        />
      </label>
      <p className="text-muted text-xs mt-2">
        适用于未指定 Shell 的所有工作区，下次启动生效。
        {shell.saving ? "正在保存…" : shell.dirty ? "待保存" : ""}
      </p>
      {shell.error && (
        <div role="alert" className="text-danger break-all">
          {shell.error}{" "}
          <button
            className="button"
            onClick={shell.ready ? shell.flush : shell.load}
          >
            重试
          </button>
        </div>
      )}
    </details>
  );
}
