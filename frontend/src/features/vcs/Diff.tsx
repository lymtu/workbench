import {
  Component,
  useState,
  useMemo,
  useRef,
  useLayoutEffect,
  type ReactNode,
} from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import { getSingularPatch } from "@pierre/diffs";
import { FileDiff, WorkerPoolContextProvider } from "@pierre/diffs/react";
import DiffWorker from "@pierre/diffs/worker/worker.js?worker";
import type { File, Patch } from "../../../bindings/workbench/internal/vcs";
import { treePath } from "./Files";

class PatchBoundary extends Component<{ children: ReactNode; text: string }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <pre className="p-3 text-xs">{this.props.text}</pre>
    ) : (
      this.props.children
    );
  }
}

function PatchContent({
  text,
  diffStyle,
}: {
  text: string;
  diffStyle: "split" | "unified";
}) {
  const fileDiff = useMemo(() => getSingularPatch(text), [text]);
  if (!fileDiff.hunks.length) return <pre className="p-3 text-xs">{text}</pre>;
  return (
    <FileDiff
      fileDiff={fileDiff}
      options={{ diffStyle, disableFileHeader: true }}
    />
  );
}

export type DiffLayout = "auto" | "unified" | "split";

type Props = {
  layout: DiffLayout;
  setLayout: (layout: DiffLayout) => void;
  file?: File;
  patch?: Patch;
  error?: string;
  maximized: boolean;
  toggle: () => void;
};
export default function Diff({
  file,
  patch,
  error,
  maximized,
  toggle,
  layout,
  setLayout,
}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);

  useLayoutEffect(() => {
    const host = container.current;
    if (!host) return;
    const observer = new ResizeObserver(([entry]) =>
      setWide(entry.contentRect.width > 720),
    );
    observer.observe(host);
    return () => observer.disconnect();
  }, []);
  const diffStyle = layout === "auto" ? (wide ? "split" : "unified") : layout;
  const action = maximized ? "还原差异" : "最大化差异";
  const title = file
    ? (file.oldPath ? file.oldPath + " → " : "") + treePath(file)
    : "差异";
  return (
    <section className="flex min-w-0 flex-1 flex-col">
      <header className="flex items-center h-10 shrink-0 border-b px-2 gap-2">
        <span title={title} className="flex-1 truncate text-xs select-text">
          {title}
        </span>
        <select
          aria-label="差异布局"
          value={layout}
          onChange={(e) => {
            const value = e.target.value;
            if (value === "auto" || value === "unified" || value === "split")
              setLayout(value);
          }}
        >
          <option value="auto">自动</option>
          <option value="unified">单栏</option>
          <option value="split">双栏</option>
        </select>
        <button
          className="icon size-7"
          aria-label={action}
          title={action}
          onClick={toggle}
          disabled={!file && !maximized}
        >
          {maximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
      </header>
      <div
        className="vcs-patch flex-1 overflow-auto select-text"
        ref={container}
      >
        {error ? (
          <p role="alert" className="p-4 text-danger break-all">
            {error}
          </p>
        ) : patch?.text ? (
          <PatchBoundary key={title} text={patch.text}>
            <WorkerPoolContextProvider
              poolOptions={{
                poolSize: 1,
                workerFactory: () => new DiffWorker(),
              }}
              highlighterOptions={{}}
            >
              <PatchContent text={patch.text} diffStyle={diffStyle} />
            </WorkerPoolContextProvider>
          </PatchBoundary>
        ) : (
          <p className="p-4 text-muted">
            {patch?.reason ||
              (!file
                ? "选择文件查看差异"
                : patch
                  ? "没有文本差异"
                  : "正在读取差异…")}
          </p>
        )}
      </div>
    </section>
  );
}
