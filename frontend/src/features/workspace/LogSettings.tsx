import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollText } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { WorkspaceService as api } from "../../../bindings/workbench/internal/desktop";
import type { LogLimits } from "../../../bindings/workbench/internal/store";
import { Events } from "../../runtime";
import type { Editors } from "./useExitFlush";
import { useManualSave } from "./useConfig";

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
  const limits = useManualSave<LogLimits, Fields>({
    visible: true,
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
    editors.set("logs", {
      name: "应用日志保留设置",
      flush: limits.flush,
    });
    return () => {
      editors.delete("logs");
    };
  }, [editors, limits.flush]);
  return { ...limits, invalid: limits.ready && !!check(limits.draft) };
}

export function LogFields({
  limits,
  disabled,
}: {
  limits: ReturnType<typeof useLogLimits>;
  disabled: boolean;
}) {
  return (
    <fieldset className="mt-7 border-t pt-6" disabled={disabled}>
      <h2 className="flex items-center gap-2 font-semibold mb-2">
        <ScrollText size={16} />
        服务日志保留限制
      </h2>
      <p className="text-xs text-muted my-2">
        适用于所有工作区。缩短保留期或调低容量上限会立即清理旧日志，无法恢复。
      </p>
      <div className="grid grid-cols-2 gap-3 mt-4">
        {(["days", "maxMB"] as const).map((key) => (
          <label key={key}>
            {key === "days" ? "保留天数" : "单服务容量（MB）"}
            <Input
              type="number"
              min={1}
              max={key === "days" ? 3650 : 10240}
              className="mt-1.5"
              disabled={!limits.ready}
              value={limits.draft[key] || ""}
              onChange={(e) => {
                limits.edit({ ...limits.draft, [key]: Number(e.target.value) });
              }}
            />
          </label>
        ))}
      </div>
      {limits.error ? (
        <div role="alert" className="text-danger break-all mt-2">
          {limits.error}{" "}
          {!limits.ready && (
            <Button variant="outline" onClick={limits.load}>
              重试日志设置
            </Button>
          )}
        </div>
      ) : (
        !limits.ready && (
          <p className="text-muted text-xs mt-2">正在读取日志设置…</p>
        )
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
      <Button variant="outline" disabled={disabled || retrying} onClick={retry}>
        重试日志清理
      </Button>
    </div>
  ) : null;
}
