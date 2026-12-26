import { useEffect, useRef, useState } from "react";
import {
  WorkspaceService,
  type Config,
} from "../../../bindings/workbench/internal/desktop";

function validate(config: Config) {
  if (
    !config ||
    !Number.isSafeInteger(config.version) ||
    config.version < 0 ||
    typeof config.shell !== "string"
  )
    throw new Error("工作区配置无效");
  return config;
}

// 每个工作区只有一个编辑器。隐藏时保留草稿和写入队列，移除时释放。
export function useConfig(id: string | null, visible: boolean) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const saved = useRef<Config | null>(null);
  const pending = useRef<string | null>(null);
  const writing = useRef<Promise<void> | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const alive = useRef(true);
  const latest = useRef("");

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      window.clearTimeout(timer.current);
    };
  }, []);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const config = validate(
        await (id === null
          ? WorkspaceService.AppShell()
          : WorkspaceService.Config(id)),
      );
      saved.current = config;
      latest.current = config.shell;
      setDraft(config.shell);
    } catch (err) {
      setError("读取配置失败 · " + String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (visible && !loading && !saved.current && !error) void load();
  }, [visible, loading, error]);

  async function flush() {
    window.clearTimeout(timer.current);
    const shell = latest.current;
    if (!saved.current) return true;
    if (shell && !shell.startsWith("/")) {
      await writing.current;
      return false;
    }
    if (!writing.current && saved.current.shell === shell) return true;
    pending.current = shell;
    if (!writing.current) {
      setSaving(true);
      setError("");
      writing.current = drain().finally(() => {
        writing.current = null;
        setSaving(false);
      });
    }
    await writing.current;
    return saved.current.shell === latest.current;
  }

  async function drain() {
    if (!saved.current) return;
    // 上一次写入成功后才能取得下一次写入版本。中途继续输入只提交最后的有效值。
    while (alive.current && pending.current !== null) {
      const value: string = pending.current;
      pending.current = null;
      if (value === saved.current.shell) continue;
      try {
        const draft = { version: saved.current.version, shell: value };
        const config = validate(
          await (id === null
            ? WorkspaceService.SaveAppShell(draft)
            : WorkspaceService.SaveConfig(id, draft)),
        );
        if (
          config.version !== saved.current.version + 1 ||
          config.shell !== value
        )
          throw new Error("保存结果无效");
        saved.current = config;
      } catch (err) {
        if (latest.current === value) {
          pending.current = null;
          setError("保存失败 · " + String(err));
        }
      }
    }
  }

  function edit(shell: string) {
    setDraft(shell);
    latest.current = shell;
    pending.current = null;
    window.clearTimeout(timer.current);
    const invalid = shell !== "" && !shell.startsWith("/");
    setError(invalid ? "请输入 Shell 的绝对路径" : "");
    if (!invalid) timer.current = window.setTimeout(flush, 400);
  }

  return {
    draft,
    edit,
    flush,
    load,
    error,
    saving,
    loading,
    ready: saved.current !== null,
    dirty: draft !== saved.current?.shell,
  };
}
