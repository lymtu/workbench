import { useState, useEffect, useEffectEvent, type RefObject } from "react";
import { flushSync } from "react-dom";
import { Events } from "../../runtime";
import { WorkspaceService } from "../../../bindings/workbench/internal/desktop";

export type Editors = Map<
  string,
  { name: string; flush: () => Promise<boolean> }
>;

export function useExitFlush(
  layoutWrites: RefObject<Promise<boolean>>,
  busy: boolean,
) {
  const [editors] = useState<Editors>(() => new Map());
  const [ready, setReady] = useState(false);
  const [locked, setLocked] = useState(true);
  const [initError, setInitError] = useState("");
  const [exitError, setError] = useState("");
  const savingDirectory = useEffectEvent(() => busy);

  useEffect(() => {
    let active: string | undefined;
    function cancel(error: string) {
      active = undefined;
      setLocked(false);
      setError(error);
    }

    const stop = Events.On("workspace:flush", async ({ data }) => {
      if (typeof data !== "string" || !data || active) return;
      active = data;
      const directoryBusyAtStart = savingDirectory();
      flushSync(() => setLocked(true));
      setError("");
      try {
        const pending = [...editors.values()];
        const results = await Promise.all(
          pending.map((editor) => editor.flush()),
        );
        const failed = pending.filter((_, index) => !results[index]);
        // 已发出的目录操作可能在等待期间追加一份新布局。
        let tail: Promise<boolean>;
        let layoutSaved: boolean;
        do {
          tail = layoutWrites.current;
          layoutSaved = await tail;
          if (active !== data) return;
        } while (tail !== layoutWrites.current);
        const error = failed.length
          ? "请先保存或取消修改 · " +
            failed.map((editor) => editor.name).join("、")
          : !layoutSaved
            ? "布局未保存"
            : directoryBusyAtStart || savingDirectory()
              ? "退出时有目录操作，请重试"
              : "";
        const accepted = await WorkspaceService.FinishFlush(data, !error);
        if (active === data && (error || !accepted))
          cancel(error ? "退出已取消 · " + error : "退出已取消");
      } catch (err) {
        if (active === data) cancel("退出失败 · " + String(err));
      }
    });
    const stopTimeout = Events.On("workspace:flush-timeout", ({ data }) => {
      if (active && active === data) cancel("保存超时，退出已取消");
    });
    WorkspaceService.Ready()
      .then(() => {
        setReady(true);
        if (!active) setLocked(false);
      })
      .catch((err) => setInitError("无法初始化退出保存 · " + String(err)));
    return () => {
      active = undefined;
      stop();
      stopTimeout();
    };
  }, [editors, layoutWrites]);
  return { ready, editors, locked, exitError, initError };
}
