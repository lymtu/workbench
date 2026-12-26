import { useEffect, useRef } from "react";
import type { Commit, Row } from "../../../bindings/workbench/internal/vcs";

export function restoreCommit(rows: Row[], previous?: Commit) {
  const commits = rows.flatMap((row) => (row.commit ? [row.commit] : []));
  const exact = commits.find((c) => c.id === previous?.id);
  if (exact) return exact;
  if (previous?.changeID) {
    const matches = commits.filter((c) => c.changeID === previous.changeID);
    if (matches.length === 1) return matches[0];
  }
  return commits.find((c) => c.working) ?? commits[0];
}

export function visibleRows(rows: Row[], count: number) {
  // 连接行属于前一批次，直到下一个真实节点才截断。
  let shown = 0;
  const end = rows.findIndex((r) => r.commit && ++shown > count);
  return end < 0 ? rows : rows.slice(0, end);
}

function timestamp(time: string) {
  if (!time) return "";
  const date = new Date(time);
  return Number.isNaN(date.valueOf())
    ? time
    : date.toLocaleString("zh-CN", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
}

type Props = {
  rows: Row[];
  truncated: boolean;
  selected?: Commit;
  select: (commit: Commit) => void;
  count: number;
  expand: (count: number) => void;
};
export default function History({
  rows,
  truncated,
  selected,
  select,
  count,
  expand,
}: Props) {
  const current = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    current.current?.scrollIntoView?.({ block: "nearest" });
  }, [selected]);
  const position = rows.findIndex((r) => r.commit === selected);
  const limit = Math.max(
    count,
    rows.slice(0, position + 1).filter((row) => row.commit).length,
  );
  const shown = visibleRows(rows, limit);
  if (!rows.length) return <p className="p-4 text-muted">当前范围没有提交</p>;
  return (
    <div className="vcs-history h-full overflow-auto py-1">
      <div className="min-w-[580px]">
        {shown.map(({ graph, commit }, i) => {
          const line = <span className="vcs-graph">{graph}</span>;
          if (!commit)
            return (
              <div key={i} className="vcs-line">
                {line}
              </div>
            );
          const { id, changeID, refs, title, author, time, working, parents } =
            commit;
          return (
            <button
              key={id + "-" + i}
              className="vcs-line hover:bg-rail aria-current:bg-selected"
              aria-current={commit === selected}
              data-commit-id={id}
              ref={commit === selected ? current : null}
              title={[
                title,
                refs,
                author,
                time,
                changeID,
                id,
                ...(parents ?? []),
              ]
                .filter(Boolean)
                .join("\n")}
              onClick={() => select(commit)}
            >
              {line}
              {refs && (
                <span className="mx-1 rounded px-1.5 bg-selected text-accent text-xs max-w-44 truncate">
                  {refs}
                </span>
              )}
              <span
                className={
                  "mx-2 flex-1 min-w-28 truncate " +
                  (working ? "font-semibold" : "")
                }
              >
                {title || (working ? "工作副本" : "（无描述）")}
              </span>
              <code className="mr-3 text-xs text-muted">
                {changeID && changeID.slice(0, 8) + " "}
                {id === "working" ? "" : id.slice(0, 8)}
              </code>
              <span className="shrink-0 w-24 truncate text-xs text-muted">
                {author}
              </span>
              <time className="shrink-0 w-32 text-right text-muted text-xs tabular-nums">
                {timestamp(time)}
              </time>
            </button>
          );
        })}
      </div>
      {shown.length < rows.length ? (
        <button className="button m-2" onClick={() => expand(limit + 100)}>
          展开更多提交
        </button>
      ) : (
        truncated && (
          <p className="m-3 text-muted">
            已达到历史查询上限，仅展示前 5000 个提交
          </p>
        )
      )}
    </div>
  );
}
