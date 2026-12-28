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

export function useConfig(id: string, visible: boolean) {
  const writer = useManualSave();
  const shell = useShellDraft(
    writer,
    () => WorkspaceService.Config(id),
    visible,
  );
  function save() {
    if (!shell.saved || shell.invalid) return Promise.resolve(false);
    if (!shell.dirty) return Promise.resolve(true);
    const config = { version: shell.saved.version, shell: shell.draft };
    return writer.run(async () => {
      const result = await WorkspaceService.SaveConfig(id, config);
      shell.verify(result);
      shell.accept(result);
    });
  }
  return {
    ...shell,
    save,
    saving: writer.saving,
    error: shell.error || writer.error,
    flush: () => writer.flush(shell.dirty),
  };
}

export function useShellDraft(
  writer: Writer,
  read: () => Promise<Config>,
  visible = true,
) {
  return useDraft<Config, string>({
    writer,
    visible,
    initial: "",
    read: async () => validate(await read()),
    fields: (config) => config.shell,
    matches: (config, value) => config.shell === value,
    check: (value) =>
      value && !value.startsWith("/") ? "请输入 Shell 的绝对路径" : "",
  });
}

type Writer = ReturnType<typeof useManualSave>;

export function useManualSave() {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const writing = useRef<Promise<boolean> | null>(null);

  function run(write: () => Promise<void>) {
    if (writing.current) return writing.current;
    setError("");
    setSaving(true);
    writing.current = write()
      .then(() => true)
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

  return {
    run,
    saving,
    error,
    canEdit: () => !writing.current,
    clearError: () => setError(""),
    // 退出只等待已确认的写入，未保存的修改由用户处理。
    flush: (dirty: boolean) => writing.current ?? Promise.resolve(!dirty),
  };
}

export function useDraft<
  T extends { version: number },
  D extends string | object,
>({
  writer,
  visible,
  initial,
  read,
  fields,
  matches,
  check,
}: {
  writer: Writer;
  visible: boolean;
  initial: D;
  read: () => Promise<T>;
  fields: (saved: T) => D;
  matches: (saved: T, value: D) => boolean;
  check: (value: D) => string;
}) {
  const [draft, setDraft] = useState<D>(initial);
  const [saved, setSaved] = useState<T | null>(null);
  const [loadError, setLoadError] = useState("");
  const reading = useRef(false);

  function accept(config: T | null) {
    if (config === null) return;
    setSaved(config);
    setDraft(fields(config));
  }

  async function load() {
    if (reading.current || saved) return;
    reading.current = true;
    setLoadError("");
    try {
      accept(await read());
    } catch (err) {
      setLoadError("读取配置失败 · " + String(err));
    } finally {
      reading.current = false;
    }
  }

  useEffect(() => {
    if (visible && !saved && !loadError) void load();
  }, [visible, saved, loadError]);

  const dirty = !!saved && !matches(saved, draft);
  const invalid = saved ? check(draft) : "";

  function verify(result: T | null) {
    if (!dirty && result === null) return;
    if (
      !dirty ||
      !result ||
      !Number.isSafeInteger(result.version) ||
      result.version !== saved.version + 1 ||
      !matches(result, draft)
    )
      throw new Error("保存结果无效");
  }

  function edit(value: D) {
    if (!saved || !writer.canEdit()) return;
    writer.clearError();
    setDraft(value);
  }

  return {
    draft,
    saved,
    edit,
    reset: () => saved && edit(fields(saved)),
    load,
    error: loadError || invalid,
    ready: saved !== null,
    dirty,
    invalid,
    verify,
    accept,
  };
}
