// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { FileTreeOptions } from "@pierre/trees";
import type {
  Commit,
  History,
  File,
  Patch,
} from "../../../bindings/workbench/internal/vcs";
import type { Activity } from "../../../bindings/workbench/internal/desktop";
import VCSPage from "./VCSPage";
import { restoreCommit, visibleRows } from "./History";

const service = vi.hoisted(() => ({
  VCSActivity: vi.fn<() => Promise<Activity>>(),
  VCSTools:
    vi.fn<() => Promise<{ git: boolean; jj: boolean; selected: string }>>(),
  SetVCSTool: vi.fn<(id: string, tool: string) => Promise<void>>(),
  VCSHistory: vi.fn<() => Promise<History>>(),
  VCSFiles: vi.fn<() => Promise<File[]>>(),
  VCSPatch: vi.fn<() => Promise<Patch>>(),
}));
vi.mock("../../../bindings/workbench/internal/desktop", () => ({
  WorkspaceService: service,
}));
let activity: () => void;
vi.mock("../../runtime", () => ({
  Events: {
    On: (event: string, handler: () => void) => {
      expect(event).toBe("desktop:activity");
      activity = handler;
      return () => {
        activity = () => {};
      };
    },
  },
}));
let tree: FileTreeOptions;
vi.mock("@pierre/trees", () => ({
  FileTree: class {
    constructor(options: FileTreeOptions) {
      tree = options;
    }
    render() {}
    cleanUp() {}
  },
}));
vi.mock("@pierre/diffs/react", () => ({
  WorkerPoolContextProvider: ({ children }: { children: ReactNode }) =>
    children,
  FileDiff: ({ options }: { options: { diffStyle: string } }) => (
    <div data-style={options.diffStyle}>patch</div>
  ),
}));
const head: Commit = {
  id: "a".repeat(40),
  changeID: "change",
  title: "同名",
  author: "Han",
  refs: "main",
  working: true,
  parents: [],
  time: "",
};
const next = { ...head, id: "b".repeat(40), working: false };
const rows = [
  { graph: "@  ", commit: head },
  { graph: "│ ~  (elided revisions)", commit: null },
  { graph: "╰─○  ", commit: next },
];
const staged = {
  path: "子目录/文件",
  oldPath: "旧名",
  status: "R",
  stage: "staged",
};
const unstaged = { ...staged, stage: "unstaged", oldPath: "", status: "M" };
let width: (px: number) => void;
beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(
        private callback: (
          entries: { contentRect: { width: number } }[],
        ) => void,
      ) {}
      observe(target: Element) {
        if (target.classList.contains("vcs-patch"))
          width = (px) => this.callback([{ contentRect: { width: px } }]);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  service.VCSActivity.mockResolvedValue({ active: true, epoch: 1 });
  service.VCSTools.mockResolvedValue({ git: true, jj: true, selected: "jj" });
  service.VCSHistory.mockResolvedValue({ rows, truncated: false });
  service.VCSFiles.mockResolvedValue([]);
  service.VCSPatch.mockResolvedValue({
    text: "diff --git a/test b/test\n--- a/test\n+++ b/test\n@@ -1 +1 @@\n-a\n+b\n",
    reason: "",
  });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}
async function change(name: string, value: string) {
  fireEvent.keyDown(screen.getByLabelText(name), { key: "Enter" });
  await act(async () =>
    fireEvent.keyDown(screen.getByRole("option", { name: value }), {
      key: "Enter",
    }),
  );
}
function refresh() {
  fireEvent.click(screen.getByLabelText("刷新版本历史"));
}

it("未激活不读取，重复活动通知合并，失焦后再聚焦和手动刷新各触发一次", async () => {
  service.VCSActivity.mockResolvedValue({ active: false, epoch: 0 });
  const view = render(<VCSPage id="a" />);
  await act(async () => {
    activity();
    refresh();
  });
  expect(service.VCSTools).not.toHaveBeenCalled();
  service.VCSActivity.mockResolvedValue({ active: true, epoch: 1 });
  await act(async () => {
    activity();
    activity();
  });
  await act(async () => activity());
  expect(service.VCSHistory).toHaveBeenCalledExactlyOnceWith("a", "jj", false);
  service.VCSActivity.mockResolvedValue({ active: false, epoch: 1 });
  await act(async () => activity());
  service.VCSActivity.mockResolvedValue({ active: true, epoch: 2 });
  await act(async () => activity());
  await act(async () => {
    refresh();
    refresh();
  });
  expect(service.VCSHistory).toHaveBeenCalledTimes(3);
  expect(service.VCSFiles).toHaveBeenCalledTimes(3);
  view.unmount();
  await act(async () => activity());
  expect(service.VCSTools).toHaveBeenCalledTimes(3);
});

it.each(["正序", "逆序"])(
  "失焦和重新聚焦查询重叠，%s返回时只刷新一次",
  async (order) => {
    render(<VCSPage id="a" />);
    await screen.findByText("没有文件变更");
    const blur = deferred<Activity>();
    const focus = deferred<Activity>();
    const latest = { active: true, epoch: 2 };
    service.VCSActivity.mockReturnValueOnce(blur.promise)
      .mockReturnValueOnce(focus.promise)
      .mockResolvedValue(latest);
    activity();
    activity();
    const finishBlur = () => blur.resolve({ active: false, epoch: 1 });
    const finishFocus = () => focus.resolve(latest);
    const [first, second] =
      order === "正序" ? [finishBlur, finishFocus] : [finishFocus, finishBlur];
    await act(async () => first());
    await act(async () => second());
    expect(service.VCSHistory).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText("刷新版本历史")).toHaveProperty(
      "disabled",
      false,
    );
    await act(async () => activity());
    expect(service.VCSTools).toHaveBeenCalledTimes(2);
    expect(service.VCSHistory).toHaveBeenCalledTimes(2);
  },
);

it("最后一次通知为失焦时忽略迟到的聚焦响应", async () => {
  render(<VCSPage id="a" />);
  await screen.findByText("没有文件变更");
  const focus = deferred<Activity>();
  service.VCSActivity.mockReturnValueOnce(focus.promise).mockResolvedValue({
    active: false,
    epoch: 2,
  });
  await act(async () => {
    activity();
    activity();
  });
  await act(async () => focus.resolve({ active: true, epoch: 2 }));
  expect(screen.getByLabelText("刷新版本历史")).toHaveProperty(
    "disabled",
    true,
  );
  expect(service.VCSTools).toHaveBeenCalledOnce();
  expect(service.VCSHistory).toHaveBeenCalledOnce();
});

it("新一轮聚焦后的历史不受旧请求影响", async () => {
  const old = deferred<History>();
  service.VCSHistory.mockReturnValueOnce(old.promise);
  render(<VCSPage id="a" />);
  await screen.findByLabelText("历史范围");
  service.VCSActivity.mockResolvedValue({ active: true, epoch: 2 });
  await act(async () => activity());
  await screen.findByText("没有文件变更");
  await act(async () => old.resolve({ rows: [], truncated: false }));
  expect(screen.getAllByText("同名")).toHaveLength(2);
  expect(service.VCSHistory).toHaveBeenCalledTimes(2);
});

it("最大化时仍可查看文件列表刷新错误并重试", async () => {
  service.VCSFiles.mockResolvedValue([staged]);
  render(<VCSPage id="a" />);
  await screen.findByText("patch");
  fireEvent.click(screen.getByLabelText("最大化差异"));
  service.VCSFiles.mockRejectedValueOnce(new Error("变更文件读取失败"));
  await act(async () => refresh());
  expect(screen.getByRole("alert").textContent).toContain("变更文件读取失败");
  screen.getByLabelText("还原差异");
  await act(async () => refresh());
  screen.getByText("patch");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("保留图线和连接行，以完整提交标识选择同名节点，change ID 有分歧时不据此猜测", async () => {
  const { container } = render(<VCSPage id="a" />);
  await screen.findByText("没有文件变更");
  expect(
    Array.from(
      container.querySelectorAll(".vcs-graph"),
      (el) => el.textContent,
    ),
  ).toEqual(rows.map((r) => r.graph));
  expect(visibleRows(rows, 1)).toEqual(rows.slice(0, 2));
  await act(async () => fireEvent.click(screen.getAllByText("同名")[1]));
  expect(service.VCSFiles).toHaveBeenLastCalledWith("a", "jj", next.id);
  const old = { ...next, id: "old" };
  expect(restoreCommit(rows, next)).toBe(next);
  expect(restoreCommit(rows.slice(1), old)).toBe(next);
  expect(restoreCommit([...rows].reverse(), old)).toBe(head);
});

it("保存工具成功才查询新工具，旧范围的迟到结果不覆盖当前历史", async () => {
  let finish: (h: History) => void = () => {};
  service.VCSHistory.mockImplementationOnce(
    () => new Promise((resolve) => (finish = resolve)),
  );
  const page = render(<VCSPage id="a" />);
  await screen.findByLabelText("历史范围");
  await change("历史范围", "全部历史");
  await act(async () => finish({ rows: [], truncated: false }));
  expect(screen.getAllByText("同名")).toHaveLength(2);
  expect(service.VCSHistory).toHaveBeenLastCalledWith("a", "jj", true);
  service.SetVCSTool.mockRejectedValueOnce(new Error("写入失败"));
  await change("版本工具", "Git");
  await screen.findByText("没有文件变更");
  expect(screen.getByRole("alert").textContent).toContain("写入失败");
  expect(service.VCSHistory).not.toHaveBeenCalledWith("a", "git", true);
  service.SetVCSTool.mockImplementation(async (_, selected) => {
    service.VCSTools.mockResolvedValue({ git: true, jj: true, selected });
  });
  await change("版本工具", "Git");
  await screen.findByText("没有文件变更");
  expect(service.SetVCSTool).toHaveBeenCalledWith("a", "git");
  expect(service.VCSHistory).toHaveBeenLastCalledWith("a", "git", true);
  service.VCSTools.mockResolvedValue({ git: false, jj: false, selected: "" });
  page.rerender(<VCSPage key="b" id="b" />);
  await screen.findByText(/根目录没有/);
  expect(service.VCSHistory).toHaveBeenCalledTimes(4);
});

it("暂存和未暂存记录分别查询，忽略旧差异，手动布局优先于容器宽度", async () => {
  service.VCSFiles.mockResolvedValue([staged, unstaged]);
  let finish: (p: Patch) => void = () => {};
  service.VCSPatch.mockImplementationOnce(
    () => new Promise((resolve) => (finish = resolve)),
  );
  render(<VCSPage id="a" />);
  await screen.findByText("正在读取差异…");
  expect(tree.paths).toEqual(["已暂存/子目录/文件", "未暂存/子目录/文件"]);
  expect(service.VCSPatch).toHaveBeenCalledWith("a", "jj", head.id, staged);
  await act(async () => tree.onSelectionChange?.(["未暂存/子目录/文件"]));
  await act(async () => finish({ text: "", reason: "旧结果" }));
  expect(service.VCSPatch).toHaveBeenLastCalledWith(
    "a",
    "jj",
    head.id,
    unstaged,
  );
  expect(screen.queryByText("旧结果")).toBeNull();
  const style = () => screen.getByText("patch").dataset.style;
  act(() => width(450));
  expect(style()).toBe("unified");
  act(() => width(940));
  expect(style()).toBe("split");
  await change("差异布局", "双栏");
  act(() => width(450));
  expect(style()).toBe("split");
  fireEvent.click(screen.getByLabelText("最大化差异"));
  expect(screen.queryByLabelText("调整历史高度")).toBeNull();
  fireEvent.click(screen.getByLabelText("还原差异"));
  screen.getByLabelText("调整历史高度");
  expect(tree.initialSelectedPaths).toEqual(["未暂存/子目录/文件"]);
  await act(async () => refresh());
  expect(screen.getByLabelText("差异布局")).toHaveProperty(
    "textContent",
    "双栏",
  );
  expect(service.VCSPatch).toHaveBeenLastCalledWith(
    "a",
    "jj",
    head.id,
    unstaged,
  );
});

it("跨工作区卸载取消旧历史，工具错误可重试并展示不可预览原因", async () => {
  const cancel = vi.fn();
  let finish: (h: History) => void = () => {};
  service.VCSHistory.mockImplementationOnce(() =>
    Object.assign(new Promise<History>((resolve) => (finish = resolve)), {
      cancel,
    }),
  ).mockRejectedValueOnce(new Error("工具缺失"));
  const page = render(<VCSPage key="a" id="a" />);
  await screen.findByLabelText("版本工具");
  page.rerender(<VCSPage key="b" id="b" />);
  expect(cancel).toHaveBeenCalledOnce();
  await act(async () => finish({ rows, truncated: false }));
  expect(screen.getByRole("alert").textContent).toContain("工具缺失");
  expect(service.VCSFiles).not.toHaveBeenCalled();
  service.VCSFiles.mockResolvedValue([staged]);
  service.VCSPatch.mockResolvedValue({ text: "", reason: "二进制文件" });
  refresh();
  await screen.findByText("二进制文件");
  expect(service.VCSPatch).toHaveBeenCalledWith("b", "jj", head.id, staged);
});

it("每次多展示一百个节点和相邻连接行，展开不重新查询仓库", async () => {
  const many = Array.from({ length: 101 }, (_, i) => ({
    graph: "○ ",
    commit: {
      ...next,
      id: i.toString(16).padStart(40, "0"),
      title: "提交 " + i,
    },
  }));
  service.VCSHistory.mockResolvedValue({
    rows: [...many.slice(0, 100), rows[1], many[100]],
    truncated: true,
  });
  render(<VCSPage id="a" />);
  await screen.findByText("提交 99");
  expect(screen.queryByText("提交 100")).toBeNull();
  screen.getByText(/elided revisions/);
  fireEvent.click(screen.getByText("展开更多提交"));
  screen.getByText("提交 100");
  screen.getByText(/历史查询上限/);
  expect(service.VCSHistory).toHaveBeenCalledOnce();
});
it("无文本块的重命名保留原始补丁", async () => {
  service.VCSFiles.mockResolvedValue([staged]);
  service.VCSPatch.mockResolvedValue({
    text: "diff --git a/a b/b\nsimilarity index 100%\nrename from a\nrename to b\n",
    reason: "",
  });
  render(<VCSPage id="a" />);
  await screen.findByText(/rename from a/);
});

it("Git 合并的两条轨道贯穿连接行，虚拟工作区不连向其他分支", async () => {
  const merge = { ...next, parents: ["left", "right"] };
  const left = { ...next, id: "left", parents: ["base"] };
  const right = { ...next, id: "right", parents: ["base"] };
  service.VCSHistory.mockResolvedValue({
    rows: [
      { graph: "● ", commit: { ...head, id: "working", parents: ["right"] } },
      { graph: "*   ", commit: merge },
      { graph: "|\\  ", commit: null },
      { graph: "| * ", commit: right },
      { graph: "* | ", commit: left },
      { graph: "|/  ", commit: null },
      { graph: "* ", commit: { ...next, id: "base" } },
    ],
    truncated: false,
  });
  const { container } = render(<VCSPage id="a" />);
  await screen.findByText("没有文件变更");
  expect(
    screen.getAllByRole("columnheader").map((cell) => cell.textContent),
  ).toEqual(["引用", "提交图", "描述", "日期", "作者", "提交 ID"]);
  const lanes = Array.from(
    container.querySelectorAll("tbody td:nth-child(2) svg"),
  );
  expect(
    lanes.map((svg) =>
      Array.from(svg.querySelectorAll("path"), (path) =>
        path.getAttribute("d"),
      ),
    ),
  ).toEqual([
    [],
    ["M10 16V32"],
    ["M0 0V12", "M-10 0L10 12"],
    ["M0 0V32", "M30 0V16", "M30 16V32"],
    ["M10 0V16", "M10 16V32", "M0 0V32"],
    ["M0 0V12", "M10 0L-10 12"],
    ["M10 0V16"],
  ]);
  expect(lanes[1].querySelector("g")?.getAttribute("stroke")).not.toBe(
    lanes[3].querySelector("g")?.getAttribute("stroke"),
  );
});

it("jj 工作副本和省略标记保留可见符号，遇未知符号时整图使用等宽原文", async () => {
  const { container } = render(<VCSPage id="a" />);
  await screen.findByText("没有文件变更");
  screen.getByText("@", { selector: "svg text" });
  screen.getByText("~");
  screen.getByText("已省略部分提交");
  service.VCSHistory.mockResolvedValue({
    rows: [rows[0], { graph: "┊ ? ", commit: null }, rows[2]],
    truncated: false,
  });
  await act(async () => refresh());
  expect(container.querySelectorAll("tbody td:nth-child(2) svg")).toHaveLength(
    0,
  );
  expect(screen.getByText("┊ ?").classList.contains("font-mono")).toBe(true);
});
