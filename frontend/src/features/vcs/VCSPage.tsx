import { SelectField } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Group, Panel, Separator } from "react-resizable-panels";
import type { Commit, File } from "../../../bindings/workbench/internal/vcs";
import { useActivity, useRepository, useFiles, usePatch } from "./queries";
import History, { restoreCommit } from "./History";
import Files from "./Files";
import Diff, { type DiffLayout } from "./Diff";
import "./vcs.css";

export default function VCSPage({ id }: { id: string }) {
  const { active, epoch, error: activityError, retry } = useActivity();
  const [all, setAll] = useState(false);
  const { available, tool, choose, saving, saveError, log, error, refresh } =
    useRepository(id, active, all, epoch);
  const [selection, setSelection] = useState<{
    commit: Commit;
    tool: string;
  }>();
  const [count, setCount] = useState(100);
  const selected = useMemo(
    () =>
      log &&
      restoreCommit(
        log.rows,
        selection?.tool === tool ? selection.commit : undefined,
      ),
    [log, selection, tool],
  );
  const list = useFiles(id, tool, selected, active && !saving);
  const [picked, pick] = useState<File>();
  const files = list?.value;
  const file =
    files?.find(
      (f) => picked && f.path === picked.path && f.stage === picked.stage,
    ) ?? files?.[0];
  const patch = usePatch(id, tool, selected?.id ?? "", file, active && !saving);
  const [maximized, maximize] = useState(false);
  const [layout, setLayout] = useState<DiffLayout>("auto");
  const [height, resize] = useState(46);
  const pending = !error && (!available || (!!tool && !log));
  const alert = activityError || error;
  return (
    <section className="vcs-page min-w-0 flex-1 flex flex-col">
      <header className="flex gap-2 px-3 items-center h-10 border-b shrink-0 overflow-x-auto">
        {available && tool && (
          <>
            <SelectField
              className="w-auto shrink-0 text-xs"
              size="sm"
              aria-label="版本工具"
              value={tool}
              disabled={!active || saving || !(available.git && available.jj)}
              options={[
                { value: "jj", label: "jj", disabled: !available.jj },
                { value: "git", label: "Git", disabled: !available.git },
              ]}
              onValueChange={(value) => {
                setCount(100);
                maximize(false);
                void choose(value);
              }}
            />
            <SelectField
              className="w-auto shrink-0 text-xs"
              size="sm"
              aria-label="历史范围"
              disabled={!active || saving}
              value={all ? "all" : "default"}
              options={[
                {
                  value: "default",
                  label: tool === "git" ? "从 HEAD 可达" : "默认历史",
                },
                { value: "all", label: "全部历史" },
              ]}
              onValueChange={(value) => {
                setAll(value === "all");
                setCount(100);
                maximize(false);
              }}
            />
          </>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-muted ml-auto"
          aria-label="刷新版本历史"
          title="刷新版本历史"
          disabled={!activityError && (!active || saving || pending)}
          onClick={() => (activityError ? retry() : refresh())}
        >
          <RefreshCw
            size={14}
            className={pending && active ? "animate-spin" : ""}
          />
        </Button>
      </header>
      {saveError && (
        <p className="px-3 text-danger" role="alert">
          {saveError}
        </p>
      )}
      {alert ? (
        <p className="p-4 text-danger break-all overflow-auto" role="alert">
          {alert}
        </p>
      ) : !log ? (
        <p className="m-auto text-muted">
          {!active
            ? "等待主窗口聚焦"
            : available && !tool
              ? "工作区根目录没有 Git 或 jj 仓库"
              : "正在读取版本历史…"}
        </p>
      ) : (
        <Group
          orientation="vertical"
          className="flex-1 min-h-0"
          onLayoutChanged={(sizes, meta) => {
            if (meta.isUserInteraction && Number.isFinite(sizes.history))
              resize(sizes.history);
          }}
        >
          {!maximized && (
            <Panel id="history" minSize="15%" defaultSize={height + "%"}>
              <History
                {...log}
                selected={selected}
                select={(commit) => setSelection({ commit, tool })}
                count={count}
                expand={setCount}
              />
            </Panel>
          )}
          {!maximized && (
            <Separator
              aria-label="调整历史高度"
              className="h-px bg-line hover:bg-accent focus:bg-accent"
            />
          )}
          <Panel id="changes" minSize="25%">
            <div className="flex h-full">
              {!maximized && (
                <section className="vcs-files flex flex-col bg-panel w-1/4 max-w-72 min-w-32 border-r">
                  <h3 className="flex items-center h-10 border-b px-3 text-xs font-medium shrink-0">
                    变更文件 {files && " · " + files.length}
                  </h3>
                  {list?.error ? (
                    <p
                      role="alert"
                      className="p-3 text-danger break-all overflow-auto"
                    >
                      {list.error}
                    </p>
                  ) : files?.length ? (
                    <Files files={files} initial={file} select={pick} />
                  ) : (
                    <p className="p-3 text-muted">
                      {!selected
                        ? "请选择提交"
                        : files
                          ? "没有文件变更"
                          : "正在读取变更…"}
                    </p>
                  )}
                </section>
              )}
              <Diff
                layout={layout}
                setLayout={setLayout}
                file={file}
                patch={patch?.value}
                error={maximized && list?.error ? list.error : patch?.error}
                maximized={maximized}
                toggle={() => maximize(!maximized)}
              />
            </div>
          </Panel>
        </Group>
      )}
    </section>
  );
}
