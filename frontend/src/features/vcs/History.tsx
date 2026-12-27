import { useEffect, useRef, useMemo } from "react";
import { GitBranch } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Graph, graphLayout } from "./Graph";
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
  const current = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    current.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [selected]);
  const position = rows.findIndex((r) => r.commit === selected);
  const limit = Math.max(
    count,
    rows.slice(0, position + 1).filter((row) => row.commit).length,
  );
  const shown = visibleRows(rows, limit);
  const width = useMemo(() => graphLayout(rows), [rows]);
  if (!rows.length) return <p className="p-4 text-muted">当前范围没有提交</p>;
  return (
    <div className="vcs-history h-full overflow-auto">
      <table
        className="w-full whitespace-nowrap text-left"
        style={{
          tableLayout: width === null ? "auto" : "fixed",
          minWidth: 506 + (width ?? 68),
        }}
      >
        <colgroup>
          <col className="vcs-refs-column" />
          <col style={{ width: width ?? "1%" }} />
          <col />
          <col className="vcs-date-column" />
          <col className="vcs-author-column" />
          <col className="vcs-id-column" />
        </colgroup>
        <thead className="sticky top-0 z-10 bg-panel text-xs text-muted">
          <tr>
            {["引用", "提交图", "描述", "日期", "作者", "提交 ID"].map(
              (label) => (
                <th scope="col" key={label}>
                  {label}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {shown.map(({ graph, commit }, i) => {
            const line = (
              <td>
                <Graph rows={rows} index={i} width={width} />
              </td>
            );
            if (!commit)
              return (
                <tr key={i}>
                  <td />
                  {line}
                  <td colSpan={4} className="text-xs text-muted">
                    {width && graph.includes("(elided revisions)")
                      ? "已省略部分提交"
                      : null}
                  </td>
                </tr>
              );
            const {
              id,
              changeID,
              refs,
              title,
              author,
              time,
              working,
              parents,
            } = commit;
            const description = title || (working ? "工作副本" : "（无描述）");
            return (
              <tr
                key={id + "-" + i}
                ref={commit === selected ? current : null}
                className="vcs-commit cursor-pointer hover:bg-panel aria-current:bg-rail"
                aria-current={commit === selected}
                data-commit-id={id}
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
                <td>
                  {refs && (
                    <span className="flex w-fit max-w-full items-center gap-1 rounded-full border border-blue-400/45 bg-blue-400/10 px-2 text-xs text-blue-700 dark:text-blue-300 h-5">
                      <GitBranch className="size-3" />
                      <span className="truncate">{refs}</span>
                    </span>
                  )}
                </td>
                {line}
                <td>
                  <Button
                    variant="ghost"
                    className={
                      "block h-8 w-full truncate p-0 text-left hover:bg-transparent dark:hover:bg-transparent " +
                      (working ? "font-semibold" : "font-normal")
                    }
                  >
                    {description}
                  </Button>
                </td>
                <td className="truncate text-xs tabular-nums text-muted">
                  <time>{timestamp(time)}</time>
                </td>
                <td>
                  {author && (
                    <span className="flex items-center gap-1.5 text-xs">
                      <span
                        aria-hidden
                        className="grid size-5 shrink-0 place-items-center rounded-full bg-selected text-[11px] font-medium text-accent"
                      >
                        {Array.from(author.trim())[0]?.toUpperCase()}
                      </span>
                      <span className="truncate">{author}</span>
                    </span>
                  )}
                </td>
                <td>
                  <code className="text-xs text-muted">
                    {id === "working" ? "" : id.slice(0, 8)}
                  </code>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {shown.length < rows.length ? (
        <Button
          variant="outline"
          size="sm"
          className="m-2"
          onClick={() => expand(limit + 100)}
        >
          展开更多提交
        </Button>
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
