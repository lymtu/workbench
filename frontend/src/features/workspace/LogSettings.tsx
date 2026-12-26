import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { WorkspaceService as api } from "../../../bindings/workbench/internal/desktop";
import type { LogLimits } from "../../../bindings/workbench/internal/store";
import { Events } from "../../runtime";
import type { Editors } from "./useExitFlush";
import { useAutoSave } from "./useConfig";

type Fields = Pick<LogLimits, "days" | "maxMB">;
function check({ days, maxMB }: Fields) {
  if (!Number.isInteger(days) || days < 1 || days > 3650)
    return "保留天数应为 1–3650 的整数";
  if (!Number.isInteger(maxMB) || maxMB < 1 || maxMB > 10240)
    return "单服务容量应为 1–10240 MB 的整数";
  return "";
}
function validate(limits: LogLimits) {
  if (
    !limits ||
    !Number.isSafeInteger(limits.version) ||
    limits.version < 0 ||
    check(limits)
  )
    throw new Error("日志保留设置无效");
  return limits;
}

export function useLogLimits(editors: Editors) {
  const limits = useAutoSave<LogLimits, Fields>({
    visible: true,
    // 调低限制会删除旧日志，不在输入中途提交。
    debounce: false,
    initial: { days: 0, maxMB: 0 },
    read: async () => validate(await api.LogLimits()),
    write: async ({ version }, fields) =>
      validate(await api.SaveLogLimits({ version, ...fields })),
    fields: ({ days, maxMB }) => ({ days, maxMB }),
    matches: (saved, value) =>
      saved.days === value.days && saved.maxMB === value.maxMB,
    check,
  });
  useLayoutEffect(() => {
    editors.set("logs", { name: "应用日志保留设置", flush: limits.flush });
    return () => {
      editors.delete("logs");
    };
  }, [editors, limits.flush]);
  return limits;
}

export function LogFields({
  limits,
  disabled,
}: {
  limits: ReturnType<typeof useLogLimits>;
  disabled: boolean;
}) {
  // 对话框按 Esc 关闭或切换工作区时，输入框可能在失焦前卸载。
  const pending = useRef<typeof limits.flush | null>(null);
  useLayoutEffect(
    () => () => {
      void pending.current?.();
    },
    [],
  );
  return (
    <fieldset className="mt-4 border-t pt-3" disabled={disabled}>
      <h3>服务日志保留限制</h3>
      <p className="text-xs text-muted my-2">
        适用于所有工作区。离开输入框时自动保存。缩短保留期或调低容量上限会立即清理旧日志，无法恢复。
      </p>
      <div className="grid grid-cols-2 gap-3">
        {(["days", "maxMB"] as const).map((key) => (
          <label key={key}>
            {key === "days" ? "保留天数" : "单服务容量（MB）"}
            <input
              type="number"
              min={1}
              max={key === "days" ? 3650 : 10240}
              className="field mt-1"
              disabled={!limits.ready}
              value={limits.draft[key] || ""}
              onChange={(e) => {
                pending.current = limits.flush;
                limits.edit({ ...limits.draft, [key]: Number(e.target.value) });
              }}
              onBlur={() => {
                pending.current = null;
                void limits.flush();
              }}
            />
          </label>
        ))}
      </div>
      {limits.error ? (
        <div role="alert" className="text-danger break-all mt-2">
          {limits.error}{" "}
          {(!limits.ready || !check(limits.draft)) && (
            <button
              className="button"
              onClick={limits.ready ? limits.flush : limits.load}
            >
              重试日志设置
            </button>
          )}
        </div>
      ) : (
        <p className="text-muted text-xs mt-2">
          {!limits.ready
            ? "正在读取日志设置…"
            : limits.saving
              ? "正在保存日志设置…"
              : limits.dirty
                ? "日志设置待保存"
                : "日志设置已保存"}
        </p>
      )}
    </fieldset>
  );
}

function warningText(value: unknown) {
  return typeof value === "string" ? value : "日志清理状态无效";
}

export function LogWarning({ disabled }: { disabled: boolean }) {
  const [message, setMessage] = useState("");
  const [retrying, setRetrying] = useState(false);
  const revision = useRef(0);
  useEffect(() => {
    const stop = Events.On("logs:warning", ({ data }) => {
      revision.current++;
      setMessage(warningText(data));
    });
    const request = ++revision.current;
    api
      .LogWarning()
      .then((value) => {
        if (request === revision.current) setMessage(warningText(value));
      })
      .catch((err) => {
        if (request === revision.current)
          setMessage("读取日志清理状态失败 · " + String(err));
      });
    return () => {
      revision.current++;
      stop();
    };
  }, []);
  async function retry() {
    const request = ++revision.current;
    setRetrying(true);
    try {
      const value = await api.RetryLogCleanup();
      if (request === revision.current) setMessage(warningText(value));
    } catch (err) {
      if (request === revision.current)
        setMessage("重试日志清理失败 · " + String(err));
    } finally {
      setRetrying(false);
    }
  }
  return message ? (
    <div role="alert" className="text-warning border-b px-5 py-2 break-all">
      {message}{" "}
      <button
        className="button"
        disabled={disabled || retrying}
        onClick={retry}
      >
        重试日志清理
      </button>
    </div>
  ) : null;
}
