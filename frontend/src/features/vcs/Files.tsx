import { Button } from "@/components/ui/button";
import { useEffect, useRef, useState } from "react";
import { FileTree } from "@pierre/trees";
import type { File } from "../../../bindings/workbench/internal/vcs";

const stages = new Map([
  ["staged", "已暂存"],
  ["unstaged", "未暂存"],
  ["untracked", "未跟踪"],
  ["conflict", "冲突"],
]);

export function treePath(file: File) {
  const stage = stages.get(file.stage) ?? file.stage;
  return stage ? stage + "/" + file.path : file.path;
}

export default function Files({
  files,
  initial,
  select,
}: {
  files: File[];
  initial?: File;
  select: (file: File) => void;
}) {
  const initialSelection = useRef(initial);
  const host = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);
  useEffect(() => {
    if (!host.current || !files.length) return;
    const byPath = new Map(files.map((f) => [treePath(f), f]));
    let tree: FileTree | undefined;
    try {
      tree = new FileTree({
        paths: [...byPath.keys()],
        initialExpansion: "open",
        initialSelectedPaths: [treePath(initialSelection.current ?? files[0])],
        renderRowDecoration({ item }) {
          const file = byPath.get(item.path);
          return file
            ? {
                text: file.status,
                title: file.oldPath
                  ? file.oldPath + " → " + file.path
                  : file.path,
              }
            : null;
        },
        onSelectionChange(paths) {
          const file = byPath.get(paths[paths.length - 1]);
          if (file) select(file);
        },
      });
      tree.render({ containerWrapper: host.current });
    } catch {
      // 目录替换同名文件等路径冲突不能让其他文件失去入口。
      setFallback(true);
    }
    return () => tree?.cleanUp();
  }, [files, select]);
  if (fallback)
    return (
      <div className="overflow-auto">
        {files.map((file) => (
          <Button
            variant="ghost"
            className="h-auto w-full justify-start whitespace-normal break-all text-left"
            key={treePath(file)}
            onClick={() => select(file)}
          >
            {file.status} {treePath(file)}
          </Button>
        ))}
      </div>
    );
  return <div ref={host} className="min-h-0 flex-1" />;
}
