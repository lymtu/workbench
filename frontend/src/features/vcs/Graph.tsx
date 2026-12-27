import type { Row } from "../../../bindings/workbench/internal/vcs";

const step = 10;
const colors = ["#3285ef", "#d4742c", "#24a37b", "#9960da", "#dc5886"];

const nodes = "*●○◆@×";

export function graphLayout(rows: Row[]) {
  let columns = 0;
  for (const { graph, commit } of rows) {
    const line = graph.trimEnd().replace(/~ +\(elided revisions\)$/, "~");
    // 自定义符号、八爪合并等布局必须整图回退，避免在局部切换字体时错列。
    if (
      /[^ *●○◆@×│├┤┬┴┼─╭╮╰╯~|/\\]/u.test(line) ||
      // Git 连续压缩多列时存在半列位移，保留原生斜线。
      Array.from(line).some((symbol, i) =>
        i % 2 === 0 ? "/\\".includes(symbol) : "|*".includes(symbol),
      ) ||
      (line.match(/[*●○◆@×]/gu)?.length ?? 0) !== Number(!!commit)
    )
      return null;
    columns = Math.max(columns, line.length);
  }
  return Math.max(68, (columns + 1) * step + 16);
}

// 只沿 CLI 相邻行的同一列接线。Git 全部分支视图的首条记录可能不是 HEAD。
function connected(
  above: Row | undefined,
  below: Row | undefined,
  column: number,
) {
  if (!above || !below) return false;
  const a = above.graph[column] ?? " ";
  const b = below.graph[column] ?? " ";
  if (nodes.includes(a) && nodes.includes(b))
    return above.commit?.parents?.includes(below.commit?.id ?? "");
  const down = "│|├┤┬┼╭╮~" + nodes;
  const up = "│|├┤┴┼╰╯~" + nodes;
  return (
    (down.includes(a) ||
      above.graph[column - 1] === "\\" ||
      above.graph[column + 1] === "/") &&
    (up.includes(b) ||
      below.graph[column + 1] === "\\" ||
      below.graph[column - 1] === "/")
  );
}

function track(symbol: string, height: number) {
  const half = height / 2;
  switch (symbol) {
    case "|":
    case "│":
      return "M0 0V" + height;
    case "─":
      return `M-5 ${half}h10`;
    case "\\":
      return `M-10 0L10 ${height}`;
    case "/":
      return `M10 0L-10 ${height}`;
    case "╭":
      return `M0 ${height}Q0 ${half} 5 ${half}`;
    case "╮":
      return `M0 ${height}Q0 ${half} -5 ${half}`;
    case "╰":
      return `M0 0Q0 ${half} 5 ${half}`;
    case "╯":
      return `M0 0Q0 ${half} -5 ${half}`;
    case "├":
      return `M0 0V${height}M0 ${half}h5`;
    case "┤":
      return `M0 0V${height}M0 ${half}h-5`;
    case "┬":
      return `M-5 ${half}h10M0 ${half}V${height}`;
    case "┴":
      return `M-5 ${half}h10M0 0V${half}`;
    case "┼":
      return `M-5 ${half}h10M0 0V${height}`;
  }
}

export function Graph({
  rows,
  index,
  width,
}: {
  rows: Row[];
  index: number;
  width: number | null;
}) {
  const { graph, commit } = rows[index];
  if (width === null)
    return (
      <span className="vcs-graph font-mono whitespace-pre leading-5">
        {graph}
      </span>
    );
  const height = commit ? 32 : graph.includes("~") ? 22 : 12;
  const mid = height / 2;
  return (
    <span className="block">
      <span className="vcs-graph sr-only">{graph}</span>
      <svg
        aria-hidden
        width={width - 16}
        height={height}
        fill="none"
        strokeLinecap="round"
      >
        {Array.from(
          graph.split("(elided revisions)")[0].trimEnd(),
          (symbol, i) => {
            if (symbol === " ") return null;
            const x = (i + 1) * step;
            const color = colors[Math.round(i / 2) % colors.length];
            const d = track(symbol, height);
            if (d)
              return (
                <path
                  key={i}
                  transform={`translate(${x})`}
                  d={d}
                  stroke={color}
                />
              );
            return (
              <g key={i} stroke={color}>
                {connected(rows[index - 1], rows[index], i) && (
                  <path d={`M${x} 0V${mid}`} />
                )}
                {connected(rows[index], rows[index + 1], i) && (
                  <path d={`M${x} ${mid}V${height}`} />
                )}
                {"@×◆~".includes(symbol) ? (
                  <g stroke="none">
                    <rect
                      x={x - 8}
                      y={mid - 8}
                      width={16}
                      height={16}
                      fill="var(--color-surface)"
                      rx={8}
                    />
                    <text
                      x={x}
                      y={mid + 5}
                      fontSize={15}
                      fill={color}
                      textAnchor="middle"
                      fontWeight={600}
                    >
                      {symbol}
                    </text>
                  </g>
                ) : (
                  <circle cx={x} cy={mid} r={4.5} fill="var(--color-surface)" />
                )}
              </g>
            );
          },
        )}
      </svg>
    </span>
  );
}
