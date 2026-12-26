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
  return useAutoSave<Config, string>({
    visible,
    initial: "",
    read: async () =>
      validate(
        await (id === null
          ? WorkspaceService.AppShell()
          : WorkspaceService.Config(id)),
      ),
    write: async ({ version }, shell) =>
      validate(
        await (id === null
          ? WorkspaceService.SaveAppShell({ version, shell })
          : WorkspaceService.SaveConfig(id, { version, shell })),
      ),
    fields: (config) => config.shell,
    matches: (config, value) => config.shell === value,
    check: (value) =>
      value && !value.startsWith("/") ? "请输入 Shell 的绝对路径" : "",
  });
}

export function useAutoSave<
  T extends { version: number },
  D extends string | object,
>({
  visible,
  debounce = true,
  initial,
  read,
  write,
  fields,
  matches,
  check,
}: {
  visible: boolean;
  debounce?: boolean;
  initial: D;
  read: () => Promise<T>;
  write: (saved: T, value: D) => Promise<T>;
  fields: (saved: T) => D;
  matches: (saved: T, value: D) => boolean;
  check: (value: D) => string;
}) {
  const [draft, setDraft] = useState<D>(initial);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const saved = useRef<T | null>(null);
  const pending = useRef<D | null>(null);
  const writing = useRef<Promise<void> | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const alive = useRef(true);
  const latest = useRef(initial);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      window.clearTimeout(timer.current);
    };
  }, []);

  const reading = useRef(false);
  async function load() {
    if (reading.current || saved.current) return;
    reading.current = true;
    setLoading(true);
    setError("");
    try {
      const config = await read();
      saved.current = config;
      latest.current = fields(config);
      setDraft(latest.current);
    } catch (err) {
      setError("读取配置失败 · " + String(err));
    } finally {
      reading.current = false;
      setLoading(false);
    }
  }

  useEffect(() => {
    if (visible && !loading && !saved.current && !error) void load();
  }, [visible, loading, error]);

  async function flush() {
    window.clearTimeout(timer.current);
    const value = latest.current;
    if (!saved.current) return true;
    if (check(value)) {
      await writing.current;
      return false;
    }
    if (!writing.current && matches(saved.current, value)) return true;
    pending.current = value;
    if (!writing.current) {
      setSaving(true);
      setError("");
      writing.current = drain().finally(() => {
        writing.current = null;
        setSaving(false);
      });
    }
    await writing.current;
    return matches(saved.current, latest.current);
  }

  async function drain() {
    if (!saved.current) return;
    // 上一次写入成功后才能取得下一次写入版本。中途继续输入只提交最后的有效值。
    while (alive.current && pending.current !== null) {
      const value: D = pending.current;
      pending.current = null;
      if (matches(saved.current, value)) continue;
      try {
        const config = await write(saved.current, value);
        if (
          config.version !== saved.current.version + 1 ||
          !matches(config, value)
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

  function edit(value: D) {
    setDraft(value);
    latest.current = value;
    pending.current = null;
    window.clearTimeout(timer.current);
    const invalid = check(value);
    setError(invalid);
    if (!invalid && debounce) timer.current = window.setTimeout(flush, 400);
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
    dirty: !saved.current || !matches(saved.current, draft),
  };
}
