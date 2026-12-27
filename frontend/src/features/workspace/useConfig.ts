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

export function useConfig(id: string | null, visible: boolean) {
  return useManualSave<Config, string>({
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

export function useManualSave<
  T extends { version: number },
  D extends string | object,
>({
  visible,
  initial,
  read,
  write,
  fields,
  matches,
  check,
}: {
  visible: boolean;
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
  const writing = useRef<Promise<boolean> | null>(null);
  const reading = useRef(false);
  async function load() {
    if (reading.current || saved.current) return;
    reading.current = true;
    setLoading(true);
    setError("");
    try {
      const config = await read();
      saved.current = config;
      setDraft(fields(config));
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

  // 退出只等待已确认的写入，未保存的修改由用户处理。
  function flush() {
    return (
      writing.current ??
      Promise.resolve(!saved.current || matches(saved.current, draft))
    );
  }

  function save() {
    if (writing.current) return writing.current;
    const previous = saved.current;
    if (!previous) return Promise.resolve(false);
    const invalid = check(draft);
    setError(invalid);
    if (invalid) return Promise.resolve(false);
    if (matches(previous, draft)) return Promise.resolve(true);

    setSaving(true);
    writing.current = write(previous, draft)
      .then((result) => {
        if (result.version !== previous.version + 1 || !matches(result, draft))
          throw new Error("保存结果无效");
        saved.current = result;
        setDraft(fields(result));
        return true;
      })
      .catch((err) => {
        setError("保存失败 · " + String(err));
        return false;
      })
      .finally(() => {
        writing.current = null;
        setSaving(false);
      });
    return writing.current;
  }

  function edit(value: D) {
    if (!saved.current || writing.current) return;
    setDraft(value);
    setError(check(value));
  }

  function reset() {
    if (!saved.current || writing.current) return;
    setDraft(fields(saved.current));
    setError("");
  }

  return {
    draft,
    saved: saved.current,
    edit,
    save,
    reset,
    flush,
    load,
    error,
    saving,
    loading,
    ready: saved.current !== null,
    dirty: !!saved.current && !matches(saved.current, draft),
  };
}
