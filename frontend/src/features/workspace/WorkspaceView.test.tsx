// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import type {
  Workspace,
  Config,
  Layout,
} from "../../../bindings/workbench/internal/desktop";
import type {
  Services,
  LogLimits,
  AppSettings,
} from "../../../bindings/workbench/internal/store";
import type {
  Snapshot,
  MemberResult,
} from "../../../bindings/workbench/internal/service";
import { WorkspaceView } from "./WorkspaceView";

const service = vi.hoisted(() => ({
  LogLimits: vi.fn<() => Promise<LogLimits>>(),
  SaveAppSettings: vi.fn<(value: AppSettings) => Promise<AppSettings>>(),
  LogWarning: vi.fn<() => Promise<string>>(),
  RetryLogCleanup: vi.fn<() => Promise<string>>(),
  ServiceLog: vi.fn<(workspace: string, id: string) => Promise<string>>(),
  AppShell: vi.fn<() => Promise<Config>>(),
  Services: vi.fn<(id: string) => Promise<Services>>(),
  SaveServices: vi.fn<(id: string, c: Services) => Promise<Services>>(),
  ServiceStates: vi.fn<(id: string) => Promise<Snapshot>>(),
  ChooseFile: vi.fn<() => Promise<string>>(),
  ChooseServiceDirectory: vi.fn<() => Promise<string>>(),
  StartGroup: vi.fn<() => Promise<MemberResult[]>>(),
  StopGroup: vi.fn<() => Promise<MemberResult[]>>(),
  StartService: vi.fn<() => Promise<void>>(),
  StopService: vi.fn<() => Promise<void>>(),
  RestartService: vi.fn<() => Promise<void>>(),
  OpenTerminal:
    vi.fn<
      (id: string, target: string) => Promise<{ runId: string; title: string }>
    >(),
  CloseTerminal:
    vi.fn<(id: string, target: string, runId: string) => Promise<boolean>>(),
  Ready: vi.fn<() => Promise<void>>(),
  FinishFlush: vi.fn<(id: string, ok: boolean) => Promise<boolean>>(),
  Layout: vi.fn<() => Promise<Layout>>(),
  SaveLayout: vi.fn<(layout: Layout) => Promise<void>>(),
  Config: vi.fn<(id: string) => Promise<Config>>(),
  SaveConfig: vi.fn<(id: string, c: Config) => Promise<Config>>(),
  List: vi.fn<() => Promise<Workspace[] | null>>(),
  Add: vi.fn<() => Promise<Workspace | null>>(),
  Relocate: vi.fn<(id: string) => Promise<Workspace | null>>(),
  RemovalTasks: vi.fn<() => Promise<{ runId: string; title: string }[]>>(),
  Remove: vi.fn<(id: string, runIds: string[]) => Promise<void>>(),
}));
vi.mock("../../../bindings/workbench/internal/desktop", () => ({
  WorkspaceService: service,
}));
vi.mock("../terminal/TerminalScreen", () => ({
  TerminalScreen: ({ runId }: { runId: string }) => (
    <textarea aria-label={runId} />
  ),
}));
const handlers = vi.hoisted(
  () => new Map<string, (event: { data: unknown }) => void>(),
);
vi.mock("../../runtime", () => ({
  Events: {
    On(name: string, handler: (event: { data: unknown }) => void) {
      handlers.set(name, handler);
      return () => handlers.delete(name);
    },
  },
}));
function exit(data = "1") {
  handlers.get("workspace:flush")?.({ data });
}
beforeEach(() => {
  service.LogLimits.mockResolvedValue({ version: 0, days: 7, maxMB: 100 });
  service.SaveAppSettings.mockImplementation(
    async ({ appShell, logLimits }) => ({
      appShell: appShell && { ...appShell, version: appShell.version + 1 },
      logLimits: logLimits && { ...logLimits, version: logLimits.version + 1 },
    }),
  );
  service.LogWarning.mockResolvedValue("");
  service.AppShell.mockResolvedValue({ version: 0, shell: "" });
  service.Services.mockResolvedValue({
    version: 0,
    environment: { files: [], variables: [] },
    groups: [],
    services: [],
  });
  service.ServiceStates.mockResolvedValue({ version: 0, states: [] });
  service.RemovalTasks.mockResolvedValue([]);
  service.Ready.mockResolvedValue(undefined);
  service.FinishFlush.mockResolvedValue(true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  service.Layout.mockResolvedValue({
    sidebarOpen: true,
    sidebarWidth: 260,
    selected: "",
    views: [],
  });
  service.Config.mockResolvedValue({ version: 0, shell: "" });
  service.SaveConfig.mockImplementation(async (_, c) => ({
    ...c,
    version: c.version + 1,
  }));
  service.SaveLayout.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  vi.resetAllMocks();
});

const a = { id: "1", name: "alpha", path: "/tmp/alpha", available: true };
const b = { id: "2", name: "beta", path: "/tmp/beta", available: true };
function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

it("读取失败可以重试，取消选择保留空列表，再次添加后显示目录", async () => {
  service.List.mockRejectedValueOnce(
    new Error("读取异常"),
  ).mockResolvedValueOnce(null);
  service.Add.mockResolvedValueOnce(null).mockResolvedValueOnce(a);
  render(<WorkspaceView />);
  expect((await screen.findByRole("alert")).textContent).toContain("读取异常");
  click("重新加载");
  await screen.findByText("选择目录");
  await act(async () => click("选择目录"));
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  click("选择目录");
  await screen.findByText(a.path);
});

it("切换后重复添加定位到原项，较早发起的刷新不覆盖结果", async () => {
  let finish: (list: Workspace[]) => void = () => {};
  service.List.mockResolvedValueOnce([a, b]).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  service.Add.mockResolvedValueOnce(a);
  render(<WorkspaceView />);
  await screen.findByText(a.path);
  click(b.name);
  screen.getByText(b.path);
  fireEvent.focus(window);
  expect(service.List).toHaveBeenCalledTimes(2);
  click("添加工作区");
  await screen.findByText(a.path);
  await act(async () => finish([b]));
  screen.getByText(a.path);
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
});

it("不可用目录定位冲突保留旧路径，重试后更新原行", async () => {
  service.List.mockResolvedValueOnce([{ ...a, available: false }]);
  service.Relocate.mockRejectedValueOnce(
    new Error("目录冲突"),
  ).mockResolvedValueOnce({ ...b, id: a.id });
  render(<WorkspaceView />);
  await screen.findByText("目录不可用");
  click("重新定位");
  expect((await screen.findByRole("alert")).textContent).toContain("目录冲突");
  screen.getByText(a.path);
  click("重新定位");
  await screen.findByText(b.path);
  expect(service.Relocate).toHaveBeenCalledWith(a.id);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
});

it("移除取消和失败均保留引用，确认成功只移除所选项", async () => {
  service.List.mockResolvedValueOnce([a, b]);
  service.Remove.mockRejectedValueOnce(
    new Error("写入失败"),
  ).mockResolvedValueOnce(undefined);
  render(<WorkspaceView />);
  await screen.findByText(a.path);
  click(b.name);
  await act(async () => click("移除引用"));
  click("取消");
  expect(service.Remove).not.toHaveBeenCalled();
  await act(async () => click("移除引用"));
  click("确认移除");
  expect((await screen.findByRole("alert")).textContent).toContain("写入失败");
  screen.getByText(b.path);
  await act(async () => click("移除引用"));
  click("确认移除");
  await screen.findByText(a.path);
  expect(service.Remove.mock.calls).toEqual([
    [b.id, []],
    [b.id, []],
  ]);
  expect(screen.queryByText(b.path)).toBeNull();
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
});

function edit(value: string) {
  const input = screen.getByRole("textbox", { name: "Shell 路径" });
  fireEvent.change(input, { target: { value } });
  return input;
}

it("箭头不切换工作区，工作区和服务共用一个可固定的配置标签，侧树不展示 Shell", async () => {
  service.List.mockResolvedValue([a, b]);
  service.Services.mockResolvedValue(groupConfig);
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  click("展开 beta");
  screen.getByText(a.path);
  expect(service.Config.mock.calls).toEqual([[a.id]]);
  click("收起 beta");
  click("展开 alpha");
  expect(screen.queryByRole("button", { name: "Shell 路径" })).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByLabelText("应用默认 Shell")).toBeNull();
  click("服务组 本地开发");
  fireEvent.doubleClick(screen.getByRole("button", { name: "pnpm dev" }));
  click(a.name);
  await act(async () => click("收起 alpha"));
  expect(screen.getAllByRole("tab")).toHaveLength(1);
  screen.getByRole("tab", { name: "工作区配置已固定", selected: true });
  expect(
    service.SaveLayout.mock.calls.at(-1)?.[0].views?.find((v) => v.id === a.id)
      ?.tabs,
  ).toEqual([{ target: "workspace", pinned: true, scrollTop: 0 }]);
  click("关闭 工作区配置");
  click("打开工作区配置");
  screen.getByRole("tab", { name: "工作区配置", selected: true });
});

it("Shell 弹窗失焦、暂停和取消不写入，选择器取消保留原路径，保存后可清空覆盖", async () => {
  service.List.mockResolvedValue([a]);
  service.ChooseFile.mockResolvedValueOnce("").mockResolvedValueOnce(
    "/bin/zsh",
  );
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  click("编辑 Shell 路径");
  screen.getByRole("dialog", { name: "编辑 Shell 路径" });
  vi.useFakeTimers();
  try {
    fireEvent.blur(edit("/bin/sh"));
    await act(async () => vi.advanceTimersByTimeAsync(600));
  } finally {
    vi.useRealTimers();
  }
  await act(async () => click("选择Shell 路径"));
  screen.getByDisplayValue("/bin/sh");
  click("取消");
  expect(service.SaveConfig).not.toHaveBeenCalled();
  click("编辑 Shell 路径");
  expect(screen.queryByDisplayValue("/bin/sh")).toBeNull();
  await act(async () => click("选择Shell 路径"));
  screen.getByDisplayValue("/bin/zsh");
  expect(service.SaveConfig).not.toHaveBeenCalled();
  await act(async () => click("保存"));
  screen.getByText("/bin/zsh");
  click("编辑 Shell 路径");
  edit("");
  await act(async () => click("保存"));
  expect(service.SaveConfig.mock.calls).toEqual([
    [a.id, { version: 0, shell: "/bin/zsh" }],
    [a.id, { version: 1, shell: "" }],
  ]);
  screen.getByText("继承应用默认 Shell");
});

it("写入失败后保留草稿和版本，可在弹窗中重试", async () => {
  service.List.mockResolvedValue([a]);
  service.SaveConfig.mockRejectedValueOnce(new Error("不可执行"));
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  click("编辑 Shell 路径");
  edit("/tmp/demo");
  click("保存");
  await screen.findByText(/不可执行/);
  screen.getByDisplayValue("/tmp/demo");
  await act(async () => click("保存"));
  screen.getByText("/tmp/demo");
  expect(service.SaveConfig.mock.calls).toEqual(
    Array(2).fill([a.id, { version: 0, shell: "/tmp/demo" }]),
  );
});

it("合并旧配置标签时保留活动位置和固定状态，恢复侧栏显隐、宽度和展开状态", async () => {
  service.List.mockResolvedValue([a, b]);
  service.Layout.mockResolvedValue({
    sidebarOpen: false,
    sidebarWidth: 314,
    selected: b.id,
    views: [
      {
        id: b.id,
        expanded: true,
        active: "shell",
        tabs: [
          { target: "workspace", pinned: true, scrollTop: 123 },
          { target: "shell", pinned: false, scrollTop: 42 },
        ],
      },
    ],
  });
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  screen.getByText(b.path);
  expect(screen.queryByRole("button", { name: b.name })).toBeNull();
  expect(screen.getByRole("tabpanel").scrollTop).toBe(42);
  expect(service.SaveLayout).not.toHaveBeenCalled();
  click("展开侧边栏");
  screen.getByRole("button", { name: "收起 beta" });
  fireEvent.scroll(screen.getByRole("tabpanel"), {
    target: { scrollTop: 71.2 },
  });
  expect(screen.getAllByRole("tab")).toHaveLength(1);
  screen.getByRole("tab", { name: "工作区配置已固定", selected: true });
  expect(Math.round(screen.getByRole("tabpanel").scrollTop)).toBe(71);
  await act(async () => click("刷新工作区"));
  expect(service.Layout).toHaveBeenCalledTimes(1);
  expect(service.SaveLayout).toHaveBeenLastCalledWith({
    sidebarOpen: true,
    sidebarWidth: 314,
    selected: b.id,
    views: [
      {
        id: b.id,
        expanded: true,
        active: "shell",
        tabs: [{ target: "shell", pinned: true, scrollTop: 71 }],
      },
    ],
  });
});

it("布局写入失败后可按最新状态重试", async () => {
  service.List.mockResolvedValue([a, b]);
  service.SaveLayout.mockRejectedValueOnce(new Error("只读"));
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  click(b.name);
  await screen.findByRole("alert");
  await act(async () => click("重试"));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(service.SaveLayout).toHaveBeenLastCalledWith(
    expect.objectContaining({ selected: b.id }),
  );
});

it("不同工作区的配置读取乱序完成，迟到的响应留在原工作区", async () => {
  service.List.mockResolvedValue([a, b]);
  let finish: (config: Config) => void = () => {};
  service.Config.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  ).mockResolvedValueOnce({ version: 8, shell: "/bin/sh" });
  render(<WorkspaceView />);
  await screen.findByText(a.path);
  click(b.name);
  await screen.findByText("/bin/sh");
  await act(async () => finish({ version: 4, shell: "/bin/zsh" }));
  screen.getByText("/bin/sh");
  click(a.name);
  screen.getByText("/bin/zsh");
});

it("布局保存进行中连续操作只排队最后一个快照", async () => {
  service.List.mockResolvedValue([a, b]);
  let finish: () => void = () => {};
  service.SaveLayout.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  await act(async () => click("展开 alpha"));
  await act(async () => click(a.name));
  await act(async () => click(b.name));
  expect(service.SaveLayout).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  expect(service.SaveLayout).toHaveBeenCalledTimes(2);
  expect(service.SaveLayout).toHaveBeenLastCalledWith(
    expect.objectContaining({
      selected: b.id,
      views: [
        expect.objectContaining({
          id: a.id,
          expanded: true,
          active: "workspace",
        }),
        expect.objectContaining({ id: b.id, active: "workspace" }),
      ],
    }),
  );
});

it("移除后恢复剩余工作区的滚动位置，再次点击工作区仍定位区块", async () => {
  service.List.mockResolvedValue([a, b]);
  service.Remove.mockResolvedValue(undefined);
  const scroll = vi.fn();
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: scroll,
  });
  try {
    render(<WorkspaceView />);
    await screen.findByText("继承应用默认 Shell");
    click(a.name);
    fireEvent.scroll(screen.getByRole("tabpanel"), {
      target: { scrollTop: 42 },
    });
    click(b.name);
    await act(async () => click("移除引用"));
    click("确认移除");
    await screen.findByText(a.path);
    expect(screen.getByRole("tabpanel").scrollTop).toBe(42);
    click("展开 alpha");
    scroll.mockClear();
    click(a.name);
    expect(scroll.mock.contexts).toContain(
      document.querySelector('[data-config="workspace"]'),
    );
  } finally {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
});

it("隐藏和菜单切换请求保留 Shell 弹窗草稿，退出不写入并提示先保存或取消", async () => {
  service.List.mockResolvedValue([a, b]);
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  click("编辑 Shell 路径");
  edit("/bin/sh");
  await act(async () => handlers.get("desktop:hide")?.({ data: null }));
  await act(async () => handlers.get("desktop:open")?.({ data: b.id }));
  await act(async () => handlers.get("desktop:settings")?.({ data: null }));
  screen.getByDisplayValue("/bin/sh");
  click("取消");
  screen.getByText(a.path);
  click("编辑 Shell 路径");
  edit("relative");
  await act(async () => exit());
  expect(service.SaveConfig).not.toHaveBeenCalled();
  within(screen.getByRole("dialog")).getByText(/请先保存或取消修改/);
  expect(service.FinishFlush).toHaveBeenCalledWith("1", false);
});

it("退出等待已确认的写入，失败取消退出，保留草稿供显式重试", async () => {
  service.List.mockResolvedValue([a]);
  let fail = () => {};
  service.SaveConfig.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = () => reject(new Error("磁盘只读"));
      }),
  );
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  click("编辑 Shell 路径");
  edit("/bin/sh");
  click("保存");
  await act(async () => exit());
  expect(service.FinishFlush).not.toHaveBeenCalled();
  await act(async () => fail());
  expect(service.FinishFlush).toHaveBeenCalledWith("1", false);
  screen.getByDisplayValue("/bin/sh");
  within(screen.getByRole("dialog")).getByText(/退出已取消/);
  await act(async () => click("保存"));
  expect(service.SaveConfig).toHaveBeenCalledTimes(2);
  await act(async () => exit("2"));
  expect(service.FinishFlush).toHaveBeenLastCalledWith("2", true);
});

it("保存超时取消退出，迟到的结果不能确认原请求", async () => {
  service.List.mockResolvedValue([a]);
  let finish: (c: Config) => void = () => {};
  service.SaveConfig.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  click("编辑 Shell 路径");
  edit("/bin/sh");
  click("保存");
  await act(async () => exit());
  act(() => handlers.get("workspace:flush-timeout")?.({ data: "1" }));
  within(screen.getByRole("dialog")).getByText(/保存超时/);
  expect(
    screen.getByRole("textbox", { name: "Shell 路径" }).closest("[inert]"),
  ).toBeNull();
  await act(async () => finish({ version: 1, shell: "/bin/sh" }));
  expect(service.FinishFlush).not.toHaveBeenCalled();
  await act(async () => exit("2"));
  expect(service.FinishFlush).toHaveBeenCalledWith("2", true);
});

it("分隔线键盘调整按新比例持久化，隐藏时不覆盖宽度", async () => {
  const width = vi
    .spyOn(HTMLElement.prototype, "offsetWidth", "get")
    .mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute("role") === "separator") return 1;
      if (this.id === "sidebar") return 260;
      if (this.id === "content") return 740;
      return 1001;
    });
  const left = vi
    .spyOn(HTMLElement.prototype, "offsetLeft", "get")
    .mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute("role") === "separator") return 260;
      if (this.id === "content") return 261;
      return 0;
    });
  const rect = vi
    .spyOn(Element.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      return new DOMRect(this.offsetLeft, 0, this.offsetWidth, 640);
    });
  const inner = vi
    .spyOn(Element.prototype, "clientWidth", "get")
    .mockReturnValue(1001);
  try {
    service.List.mockResolvedValue([a]);
    render(<WorkspaceView />);
    const separator = await screen.findByRole("separator");
    fireEvent.keyDown(separator, { key: "ArrowRight", code: "ArrowRight" });
    await act(async () => click("收起侧边栏"));
    expect(
      service.SaveLayout.mock.calls.at(-1)?.[0].sidebarWidth,
    ).toBeGreaterThan(260);
  } finally {
    width.mockRestore();
    inner.mockRestore();
    left.mockRestore();
    rect.mockRestore();
  }
});

it.each([true, false])(
  "退出时添加目录仍在进行，等待追加的布局写入后拒绝退出（末次成功 %s）",
  async (success) => {
    service.List.mockResolvedValue([a]);
    let finishFirst: () => void = () => {};
    let finishSecond: () => void = () => {};
    let add: (workspace: Workspace) => void = () => {};
    service.SaveLayout.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishFirst = resolve;
        }),
    ).mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          finishSecond = () =>
            success ? resolve() : reject(new Error("磁盘只读"));
        }),
    );
    service.Add.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          add = resolve;
        }),
    );
    render(<WorkspaceView />);
    await screen.findByText("继承应用默认 Shell");
    await act(async () => click("展开 alpha"));
    click("添加工作区");
    await act(async () => exit());
    await act(async () => add(b));
    screen.getByText(b.path);
    await act(async () => finishFirst());
    expect(service.SaveLayout).toHaveBeenLastCalledWith(
      expect.objectContaining({ selected: b.id }),
    );
    expect(service.FinishFlush).not.toHaveBeenCalled();
    await act(async () => finishSecond());
    expect(service.FinishFlush).toHaveBeenCalledWith("1", false);
    screen.getByText(success ? /退出时有目录操作/ : /布局未保存/);
  },
);

it("退出保存时已打开的移除弹窗不能提交，退出取消后可继续操作", async () => {
  service.List.mockResolvedValue([a]);
  let fail: () => void = () => {};
  service.SaveLayout.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = () => reject(new Error("磁盘只读"));
      }),
  );
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  await act(async () => click("展开 alpha"));
  await act(async () => click("移除引用"));
  await act(async () => exit());
  const confirm = screen.getByRole("button", { name: "确认移除" });
  expect(confirm.hasAttribute("disabled")).toBe(true);
  fireEvent.click(confirm);
  expect(service.Remove).not.toHaveBeenCalled();
  await act(async () => fail());
  expect(service.FinishFlush).toHaveBeenCalledWith("1", false);
  expect(confirm.hasAttribute("disabled")).toBe(false);
});

async function newShell() {
  fireEvent.keyDown(screen.getByRole("button", { name: "新建标签" }), {
    key: "Enter",
  });
  fireEvent.click(await screen.findByRole("menuitem", { name: "终端" }));
}

it("新建终端不提交应用草稿，保留预览，切换工作区后复用原终端，关闭取消和失败均保留标签", async () => {
  service.List.mockResolvedValue([a, b]);
  service.OpenTerminal.mockResolvedValue({ runId: "run-a", title: "zsh" });
  service.CloseTerminal.mockResolvedValueOnce(false)
    .mockRejectedValueOnce(new Error("停止失败"))
    .mockResolvedValueOnce(true);
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  click("应用设置");
  fill("应用默认 Shell", "/bin/zsh");
  click("返回工作区");
  await newShell();
  const terminal = await screen.findByLabelText("run-a");
  expect(service.SaveAppSettings).not.toHaveBeenCalled();
  expect(service.SaveConfig).not.toHaveBeenCalled();
  const target = service.OpenTerminal.mock.calls[0][1];
  expect(target).toMatch(/^terminal:/);
  expect(service.SaveLayout.mock.calls.at(-1)?.[0].views?.[0]).toEqual({
    id: a.id,
    active: target,
    expanded: false,
    tabs: [
      { target: "workspace", pinned: false, scrollTop: 0 },
      { target, pinned: true, scrollTop: 0 },
    ],
  });
  click(b.name);
  await screen.findByText("继承应用默认 Shell");
  expect(terminal.closest("[hidden]")).toBeTruthy();
  click(a.name);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "zsh" }), { button: 0 });
  expect(screen.getByLabelText("run-a")).toBe(terminal);
  expect(terminal.closest("[hidden]")).toBeNull();
  expect(service.OpenTerminal).toHaveBeenCalledTimes(1);
  await act(async () => click("关闭 zsh"));
  expect(service.CloseTerminal).toHaveBeenCalledWith(a.id, target, "run-a");
  await act(async () => click("关闭 zsh"));
  screen.getByText(/停止失败/);
  expect(screen.getByLabelText("run-a")).toBe(terminal);
  await act(async () => click("关闭 zsh"));
  expect(screen.queryByLabelText("run-a")).toBeNull();
  screen.getByRole("tab", { name: "工作区配置", selected: true });
});

it("恢复布局时等待 Ready 后为所有工作区创建 Shell，相同标签 ID 仍按工作区隔离", async () => {
  const target = "terminal:9e71b7e6-1aaf-4d46-a6ce-f8fb302fd43d";
  service.List.mockResolvedValue([a, b]);
  service.Layout.mockResolvedValue({
    sidebarOpen: true,
    sidebarWidth: 300,
    selected: a.id,
    views: [a, b].map(({ id }) => ({
      id,
      active: target,
      expanded: false,
      tabs: [{ target, pinned: true, scrollTop: 0 }],
    })),
  });
  let ready = () => {};
  service.Ready.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        ready = resolve;
      }),
  );
  service.OpenTerminal.mockImplementation(async (id) => ({
    runId: "run-" + id,
    title: "sh" + id,
  }));
  render(<WorkspaceView />);
  await screen.findByRole("tab", { name: "终端" });
  expect(service.OpenTerminal).not.toHaveBeenCalled();
  await act(async () => ready());
  expect(service.OpenTerminal.mock.calls).toEqual([
    [a.id, target],
    [b.id, target],
  ]);
  await screen.findByLabelText("run-1");
  click(b.name);
  fireEvent.mouseDown(screen.getByRole("tab", { name: "sh2" }), { button: 0 });
  await screen.findByLabelText("run-2");
  expect(screen.getByLabelText("run-1").closest("[hidden]")).toBeTruthy();
});
it("移除确认列出任务，取消后重新查询，提交最新运行 ID，失败保留工作区", async () => {
  service.List.mockResolvedValue([a, b]);
  service.RemovalTasks.mockResolvedValueOnce([
    { title: "zsh", runId: "old" },
  ]).mockResolvedValueOnce([{ title: "bash", runId: "new" }]);
  service.Remove.mockRejectedValueOnce(new Error("任务已改变"));
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  click("移除引用");
  await screen.findByText("zsh");
  click("取消");
  expect(service.Remove).not.toHaveBeenCalled();
  click("移除引用");
  await screen.findByText("bash");
  click("确认移除");
  await screen.findByText(/任务已改变/);
  expect(service.Remove).toHaveBeenCalledWith(a.id, ["new"]);
  screen.getByText(a.path);
});

it("无效应用草稿不阻止启动，失败可在原标签重试，取消退出后可继续操作", async () => {
  service.List.mockResolvedValue([a]);
  service.OpenTerminal.mockRejectedValueOnce(
    new Error("Shell 不可用"),
  ).mockResolvedValueOnce({ title: "sh", runId: "retried" });
  service.FinishFlush.mockResolvedValueOnce(false);
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  click("应用设置");
  fill("应用默认 Shell", "relative");
  click("返回工作区");
  await newShell();
  expect(service.SaveAppSettings).not.toHaveBeenCalled();
  await screen.findByText(/Shell 不可用/);
  click("重试启动");
  const terminal = await screen.findByLabelText("retried");
  expect(service.OpenTerminal.mock.calls[1]).toEqual(
    service.OpenTerminal.mock.calls[0],
  );
  await act(async () => exit());
  expect(terminal.closest("[inert]")).toBeNull();
  expect(service.CloseTerminal).not.toHaveBeenCalled();
  click("应用设置");
  click("取消");
  click("返回工作区");
  fireEvent.click(screen.getByRole("tab", { name: "sh" }));
  expect(document.activeElement).toBe(terminal);
});

const serviceID = "43bb29d7-b994-490f-b4e2-9df7b98a102f";
const environment = { files: [], variables: [] };
const definition = {
  id: serviceID,
  command: "pnpm dev",
  shell: "",
  dir: "",
  environment,
  autoRestart: false,
  maxRetries: 3,
  retrySeconds: 5,
  saveLogs: false,
};
const state = {
  id: serviceID,
  title: definition.command,
  runId: "process",
  runStart: 0,
  status: "running",
  error: "",
  exitCode: null,
  retries: 0,
  warnings: [],
};

it("在其他工作区启停服务不改变当前标签，配置可以固定，隐藏服务终端继续运行", async () => {
  service.List.mockResolvedValue([a, b]);
  service.Services.mockImplementation(async (id) => ({
    version: 0,
    environment,
    groups: [],
    services: id === b.id ? [definition] : [],
  }));
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  click("展开 beta");
  service.ServiceStates.mockResolvedValueOnce({ version: 2, states: [state] });
  await act(async () => click("启动 pnpm dev"));
  expect(service.StartService).toHaveBeenCalledWith(b.id, serviceID);
  screen.getByText(a.path);
  screen.getByRole("tab", { name: "工作区配置", selected: true });
  fireEvent.doubleClick(screen.getByRole("button", { name: "pnpm dev" }));
  screen.getByRole("tab", { name: "工作区配置已固定", selected: true });
  click("查看终端");
  await screen.findByLabelText("process");
  click("关闭 pnpm dev");
  expect(service.StopService).not.toHaveBeenCalled();
  expect(service.CloseTerminal).not.toHaveBeenCalled();
  click("查看终端");
  await screen.findByLabelText("process");
  expect(service.StartService).toHaveBeenCalledTimes(1);
  service.ServiceStates.mockResolvedValueOnce({
    version: 3,
    states: [{ ...state, status: "stopped", exitCode: 0 }],
  });
  await act(async () => click("停止 pnpm dev"));
  expect(service.StopService).toHaveBeenCalledWith(b.id, serviceID);
  screen.getByText(/退出码 0/);
  screen.getByRole("tab", { name: "pnpm dev", selected: true });
  expect(screen.queryByRole("button", { name: "重启" })).toBeNull();
  service.ServiceStates.mockResolvedValueOnce({
    version: 4,
    states: [{ ...state, runId: "second" }],
  });
  await act(async () => click("启动"));
  await screen.findByLabelText("second");
  expect(screen.queryByLabelText("process")).toBeNull();
  service.ServiceStates.mockResolvedValueOnce({
    version: 5,
    states: [{ ...state, runId: "another" }],
  });
  await act(async () => click("重启"));
  expect(service.RestartService).toHaveBeenCalledWith(b.id, serviceID);
  await screen.findByLabelText("another");
  expect(screen.queryByLabelText("second")).toBeNull();
});

it("恢复服务标签不创建进程，运行状态变更读取快照，焦点刷新忽略旧版本", async () => {
  service.List.mockResolvedValue([a]);
  service.Services.mockResolvedValue({
    version: 0,
    environment,
    groups: [],
    services: [definition],
  });
  const target = "service:" + serviceID;
  service.Layout.mockResolvedValue({
    sidebarOpen: true,
    sidebarWidth: 260,
    selected: a.id,
    views: [
      {
        id: a.id,
        expanded: false,
        active: target,
        tabs: [{ target, pinned: true, scrollTop: 0 }],
      },
    ],
  });
  render(<WorkspaceView />);
  await screen.findByText("已停止");
  expect(service.OpenTerminal).not.toHaveBeenCalled();
  expect(service.StartService).not.toHaveBeenCalled();
  service.ServiceStates.mockResolvedValueOnce({
    version: 5,
    states: [
      {
        ...state,
        status: "retrying",
        retries: 2,
        exitCode: 1,
        warnings: ["文件 .env 不存在"],
      },
    ],
  });
  await act(async () =>
    handlers.get("service:changed")?.({
      data: { workspaceId: a.id, version: 5 },
    }),
  );
  screen.getByText(/等待重试 · 退出码 1/);
  screen.getByText(/文件 .env 不存在/);
  await act(async () => {
    fireEvent.focus(window);
  });
  screen.getByText(/等待重试/);
  expect(screen.queryByRole("button", { name: "重启" })).toBeNull();
  await act(async () => click("停止"));
  expect(service.StopService).toHaveBeenCalledWith(a.id, serviceID);
});

function fill(name: string, value: string) {
  const element = screen.getByLabelText(name);
  fireEvent.change(element, { target: { value } });
  return element;
}
it("仅填命令创建服务，保存中禁用编辑，复用新 ID，启动不提交应用草稿", async () => {
  service.List.mockResolvedValue([a]);
  let finish: (value: Services) => void = () => {};
  service.SaveServices.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  ).mockImplementation(async (_, c) => ({ ...c, version: c.version + 1 }));
  service.ChooseServiceDirectory.mockResolvedValueOnce(
    "/tmp/tools",
  ).mockResolvedValueOnce("");
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  click("添加服务");
  screen.getByRole("dialog", { name: "添加服务" });
  screen.getByRole("button", { name: "高级配置", expanded: false });
  expect(screen.queryByRole("button", { name: "选择工作目录" })).toBeNull();
  const command = fill("启动命令", "pnpm dev");
  fireEvent.blur(command);
  expect(service.SaveServices).not.toHaveBeenCalled();
  click("保存");
  expect(command.matches(":disabled")).toBe(true);
  expect(service.SaveServices).toHaveBeenCalledWith(a.id, {
    version: 0,
    environment,
    groups: [],
    services: [{ ...definition, id: "" }],
  });
  await act(async () =>
    finish({ version: 1, environment, groups: [], services: [definition] }),
  );
  click("编辑服务 pnpm dev");
  screen.getByRole("dialog", { name: "编辑服务" });
  fill("启动命令", "pnpm start");
  click("高级配置");
  await act(async () => click("选择工作目录"));
  await act(async () => click("选择工作目录"));
  service.ChooseFile.mockResolvedValueOnce("/bin/bash").mockResolvedValueOnce(
    "/tmp/tools/.env",
  );
  await act(async () => click("选择服务 Shell"));
  click("文件");
  await act(async () => click("选择环境变量文件 1"));
  click("高级配置");
  screen.getByRole("button", { name: "高级配置", expanded: false });
  click("高级配置");
  screen.getByRole("button", { name: "高级配置", expanded: true });
  screen.getByDisplayValue("/tmp/tools");
  screen.getByDisplayValue("/bin/bash");
  screen.getByDisplayValue("/tmp/tools/.env");
  expect(service.SaveServices).toHaveBeenCalledTimes(1);
  await act(async () => click("保存"));
  expect(service.SaveServices).toHaveBeenLastCalledWith(a.id, {
    version: 1,
    environment,
    groups: [],
    services: [
      {
        ...definition,
        command: "pnpm start",
        dir: "/tmp/tools",
        shell: "/bin/bash",
        environment: { files: ["/tmp/tools/.env"], variables: [] },
      },
    ],
  });
  click("应用设置");
  fill("应用默认 Shell", "/bin/zsh");
  click("返回工作区");
  await act(async () => click("启动"));
  expect(service.SaveAppSettings).not.toHaveBeenCalled();
  expect(service.SaveServices).toHaveBeenCalledTimes(2);
  expect(service.StartService).toHaveBeenCalledWith(a.id, serviceID);
});

it("编辑运行中的服务只在保存后生效，不触发重启，取消和停止不提交其他草稿", async () => {
  service.List.mockResolvedValue([a]);
  service.Services.mockResolvedValue({
    ...groupConfig,
    groups: [],
    services: [definition],
  });
  service.ServiceStates.mockResolvedValue({ version: 1, states: [state] });
  service.SaveServices.mockImplementation(async (_, c) => ({
    ...c,
    version: c.version + 1,
  }));
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  screen.getByText(/下次启动生效/);
  click("编辑服务 pnpm dev");
  fill("启动命令", "pnpm start");
  click("高级配置");
  service.ChooseFile.mockResolvedValueOnce("/bin/bash").mockResolvedValueOnce(
    "",
  );
  await act(async () => click("选择服务 Shell"));
  await act(async () => click("选择服务 Shell"));
  screen.getByDisplayValue("/bin/bash");
  await act(async () => click("保存"));
  expect(service.SaveServices).toHaveBeenCalledWith(a.id, {
    version: 0,
    groups: [],
    environment,
    services: [{ ...definition, command: "pnpm start", shell: "/bin/bash" }],
  });
  expect(service.RestartService).not.toHaveBeenCalled();
  expect(service.StopService).not.toHaveBeenCalled();
  expect(service.StartService).not.toHaveBeenCalled();
  click("编辑服务 pnpm start");
  fill("启动命令", "pnpm build");
  click("取消");
  click("应用设置");
  fill("应用默认 Shell", "/bin/sh");
  click("返回工作区");
  await act(async () => click("停止"));
  expect(service.StopService).toHaveBeenCalledWith(a.id, serviceID);
  expect(service.SaveServices).toHaveBeenCalledTimes(1);
  expect(service.SaveAppSettings).not.toHaveBeenCalled();
  screen.getByRole("button", { name: "编辑服务 pnpm start" });
});

it("敏感值保存失败可重试，成功后清空输入，后续只传已设置标志，无效草稿阻止退出", async () => {
  service.List.mockResolvedValue([a]);
  const secret = { name: "TOKEN", value: "", isSet: true, sensitive: true };
  service.SaveServices.mockRejectedValueOnce(new Error("钥匙串拒绝访问"))
    .mockResolvedValueOnce({
      version: 1,
      groups: [],
      services: [],
      environment: { files: [], variables: [secret] },
    })
    .mockImplementation(async (_, c) => ({ ...c, version: c.version + 1 }));
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  click("编辑工作区环境变量");
  click("敏感变量");
  fill("变量名 1", "TOKEN");
  fireEvent.blur(fill("变量值 1", "example"));
  expect(service.SaveServices).not.toHaveBeenCalled();
  click("保存");
  await screen.findByText(/钥匙串拒绝访问/);
  expect(screen.getByDisplayValue("example").getAttribute("type")).toBe(
    "password",
  );
  await act(async () => click("保存"));
  expect(screen.queryByDisplayValue("example")).toBeNull();
  expect(document.body.textContent).not.toContain("example");
  click("编辑工作区环境变量");
  expect(screen.getByLabelText("变量值 1").getAttribute("value")).toBe("");
  click("文件");
  fireEvent.blur(fill("环境变量文件 1", ".env"));
  service.ChooseFile.mockResolvedValueOnce("");
  await act(async () => click("选择环境变量文件 1"));
  screen.getByDisplayValue(".env");
  await act(async () => click("保存"));
  expect(service.SaveServices.mock.calls.at(-1)?.[1].environment).toEqual({
    files: [".env"],
    variables: [secret],
  });
  click("编辑工作区环境变量");
  fill("变量名 1", "RENAMED");
  await act(async () => click("保存"));
  expect(service.SaveServices).toHaveBeenCalledTimes(3);
  await act(async () => exit());
  expect(service.FinishFlush).toHaveBeenCalledWith("1", false);
  screen.getByText(/请填写敏感值/);
});

it("服务配置响应含敏感明文时拒绝展示，错误提示不泄露值", async () => {
  service.List.mockResolvedValue([a]);
  service.Services.mockResolvedValue({
    ...groupConfig,
    environment: {
      files: [],
      variables: [
        {
          name: "TOKEN",
          value: "unsafe-response",
          sensitive: true,
          isSet: true,
        },
      ],
    },
  });
  render(<WorkspaceView />);
  await screen.findByText(/环境变量数据无效/);
  expect(document.body.innerHTML).not.toContain("unsafe-response");
  expect(
    screen.queryByRole("button", { name: "编辑工作区环境变量" }),
  ).toBeNull();
  expect(service.SaveServices).not.toHaveBeenCalled();
});

it("敏感值输入中途暂停、失焦和取消不覆盖钥匙串，取消后移除草稿", async () => {
  service.List.mockResolvedValue([a]);
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  click("编辑工作区环境变量");
  click("敏感变量");
  fill("变量名 1", "TOKEN");
  fireEvent.focus(screen.getByLabelText("变量值 1"));
  vi.useFakeTimers();
  try {
    fill("变量值 1", "part");
    await act(async () => vi.advanceTimersByTimeAsync(600));
    expect(service.SaveServices).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.blur(fill("变量值 1", "part-two"));
    });
    click("取消");
    click("编辑工作区环境变量");
    expect(screen.queryByDisplayValue("part-two")).toBeNull();
    expect(screen.queryByLabelText("变量值 1")).toBeNull();
    expect(service.SaveServices).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("删除服务失败保留标签，重试成功后只清除对应终端标签", async () => {
  service.List.mockResolvedValue([a]);
  service.Services.mockResolvedValue({
    version: 0,
    environment,
    groups: [],
    services: [definition],
  });
  service.SaveServices.mockRejectedValueOnce(
    new Error("有运行中的服务"),
  ).mockResolvedValueOnce({
    version: 1,
    environment,
    groups: [],
    services: [],
  });
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  click("展开 alpha");
  fireEvent.doubleClick(screen.getByRole("button", { name: "pnpm dev" }));
  click("查看终端");
  click(a.name);
  click("删除服务");
  click("确认删除");
  await screen.findByText(/有运行中的服务/);
  expect(screen.getAllByRole("tab", { hidden: true })).toHaveLength(2);
  await act(async () => click("确认删除"));
  expect(screen.getAllByRole("tab")).toHaveLength(1);
  screen.getByRole("tab", { name: "工作区配置已固定", selected: true });
  expect(service.StopService).not.toHaveBeenCalled();
});

const apiDefinition = {
  ...definition,
  id: "8c467fd4-561c-4031-b2e8-80530e74810c",
  command: "go run .",
};
const devGroup = {
  id: "cd39458d-fd6a-4d10-8b2e-28b6d7e1210f",
  name: "本地开发",
  serviceIds: [serviceID, apiDefinition.id],
};
const groupConfig = {
  version: 0,
  environment,
  services: [definition, apiDefinition],
  groups: [devGroup],
};
const results = devGroup.serviceIds.map((serviceId) => ({
  serviceId,
  error: "",
}));
const apiState = {
  ...state,
  id: apiDefinition.id,
  title: apiDefinition.command,
};

it("跨工作区组操作不跳转，部分失败可单独重试，按钮随运行数变化", async () => {
  service.List.mockResolvedValue([a, b]);
  service.Services.mockImplementation(async (id) =>
    id === b.id ? groupConfig : { ...groupConfig, groups: [], services: [] },
  );
  service.StartGroup.mockResolvedValue([
    results[0],
    { ...results[1], error: "命令不可用" },
  ]);
  service.StopGroup.mockResolvedValue(results);
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  click("展开 beta");
  expect(screen.queryByLabelText("停止服务组 本地开发")).toBeNull();
  service.ServiceStates.mockResolvedValueOnce({ version: 1, states: [state] });
  await act(async () => click("启动服务组 本地开发"));
  expect(service.StartGroup).toHaveBeenCalledWith(b.id, devGroup.id);
  screen.getByText("命令不可用");
  screen.getByLabelText("启动服务组 本地开发");
  screen.getByLabelText("停止服务组 本地开发");
  service.ServiceStates.mockResolvedValueOnce({
    version: 2,
    states: [state, apiState],
  });
  await act(async () => click("启动 go run ."));
  expect(service.StartService).toHaveBeenCalledWith(b.id, apiDefinition.id);
  expect(screen.queryByText("命令不可用")).toBeNull();
  expect(screen.queryByLabelText("启动服务组 本地开发")).toBeNull();
  service.ServiceStates.mockResolvedValueOnce({
    version: 3,
    states: [apiState],
  });
  await act(async () => click("停止服务组 本地开发"));
  expect(service.StopGroup).toHaveBeenCalledWith(b.id, devGroup.id);
  screen.getByText("1/2");
  service.StartGroup.mockResolvedValueOnce(results);
  service.ServiceStates.mockResolvedValueOnce({
    version: 4,
    states: [state, apiState],
  });
  await act(async () => click("启动服务组 本地开发"));
  expect(service.StartGroup).toHaveBeenCalledTimes(2);
  screen.getByText(a.path);
  screen.getByRole("tab", { selected: true, name: "工作区配置" });
});

it("冷启动恢复组配置不执行命令，可固定、定位成员并删除组保留服务", async () => {
  service.List.mockResolvedValue([a]);
  service.Services.mockResolvedValue(groupConfig);
  service.SaveServices.mockImplementation(async (_, c) => ({
    ...c,
    version: c.version + 1,
  }));
  const target = "group:" + devGroup.id;
  service.Layout.mockResolvedValue({
    sidebarOpen: true,
    sidebarWidth: 260,
    selected: a.id,
    views: [
      {
        id: a.id,
        active: target,
        expanded: true,
        tabs: [{ target, pinned: false, scrollTop: 30 }],
      },
    ],
  });
  render(<WorkspaceView />);
  await screen.findByRole("tab", { name: "工作区配置", selected: true });
  fireEvent.doubleClick(
    screen.getByRole("button", { name: "服务组 本地开发" }),
  );
  await act(async () => click("定位服务 pnpm dev"));
  screen.getByRole("tab", { name: "工作区配置已固定", selected: true });
  expect(screen.getAllByRole("tab")).toHaveLength(1);
  expect(service.SaveLayout.mock.calls.at(-1)?.[0].views?.[0].tabs).toEqual([
    expect.objectContaining({ target: "config:" + serviceID, pinned: true }),
  ]);
  click("服务组 本地开发");
  click("删除服务组");
  click("确认删除");
  await act(async () => exit());
  expect(service.SaveServices).toHaveBeenCalledWith(a.id, {
    ...groupConfig,
    groups: [],
  });
  expect(screen.getAllByRole("tab")).toHaveLength(1);
  expect(service.StartGroup).not.toHaveBeenCalled();
  expect(service.StopGroup).not.toHaveBeenCalled();
  expect(service.StartService).not.toHaveBeenCalled();
  expect(service.StopService).not.toHaveBeenCalled();
});

it("创建组后通过弹窗添加成员，保留新 ID，删除服务同步移除引用", async () => {
  service.List.mockResolvedValue([a]);
  service.Services.mockResolvedValue({
    ...groupConfig,
    services: [definition],
    groups: [],
  });
  let finish: (value: Services) => void = () => {};
  service.SaveServices.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  ).mockImplementation(async (_, c) => ({ ...c, version: c.version + 1 }));
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  click("添加服务组");
  const name = screen.getByLabelText("服务组名称");
  fireEvent.change(name, { target: { value: devGroup.name } });
  fireEvent.blur(name);
  expect(service.SaveServices).not.toHaveBeenCalled();
  click("保存");
  expect(name.matches(":disabled")).toBe(true);
  const first = service.SaveServices.mock.calls[0][1];
  expect(first.groups).toEqual([
    { name: devGroup.name, id: "", serviceIds: [] },
  ]);
  await act(async () =>
    finish({ ...first, version: 1, groups: [{ ...devGroup, serviceIds: [] }] }),
  );
  click("编辑服务组 本地开发");
  HTMLElement.prototype.scrollIntoView = vi.fn();
  try {
    fireEvent.keyDown(screen.getByRole("combobox", { name: "添加成员" }), {
      key: "Enter",
    });
    fireEvent.keyDown(await screen.findByRole("option", { name: "pnpm dev" }), {
      key: "Enter",
    });
    await act(async () => click("保存"));
  } finally {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
  expect(service.SaveServices.mock.calls[1][1].groups).toEqual([
    { ...devGroup, serviceIds: [serviceID] },
  ]);
  click("删除服务");
  click("确认删除");
  await act(async () => exit());
  expect(service.SaveServices.mock.calls.at(-1)?.[1]).toEqual({
    version: 2,
    environment,
    services: [],
    groups: [{ ...devGroup, serviceIds: [] }],
  });
  expect(service.StopGroup).not.toHaveBeenCalled();
  expect(service.StartGroup).not.toHaveBeenCalled();
});

it("运行时移出成员失败保留草稿，显式重试后可按新成员停组", async () => {
  service.List.mockResolvedValue([a, b]);
  service.Services.mockImplementation(async (id) =>
    id === a.id ? groupConfig : { ...groupConfig, groups: [], services: [] },
  );
  service.ServiceStates.mockResolvedValue({
    version: 1,
    states: [state, apiState],
  });
  service.SaveServices.mockRejectedValueOnce(
    new Error("保存异常"),
  ).mockImplementation(async (_, c) => ({ ...c, version: c.version + 1 }));
  service.StopGroup.mockResolvedValue([results[1]]);
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  click("展开 alpha");
  click("编辑服务组 本地开发");
  click("移除成员 pnpm dev");
  await act(async () => click("保存"));
  screen.getByText(/保存异常/);
  expect(service.StopGroup).not.toHaveBeenCalled();
  expect(screen.queryByLabelText("移除成员 pnpm dev")).toBeNull();
  await act(async () => click("保存"));
  click(b.name);
  click(a.name);
  expect(screen.queryByLabelText("定位服务 pnpm dev")).toBeNull();
  await act(async () => click("停止服务组 本地开发"));
  expect(service.SaveServices).toHaveBeenLastCalledWith(a.id, {
    ...groupConfig,
    groups: [{ ...devGroup, serviceIds: [apiDefinition.id] }],
  });
  expect(service.SaveServices).toHaveBeenCalledTimes(2);
  expect(service.StopGroup).toHaveBeenCalledWith(a.id, devGroup.id);
  expect(service.StopService).not.toHaveBeenCalled();
});

it("共享成员手动停止后两个组都可补启，局部停组只调用目标组且拒绝重复结果", async () => {
  service.List.mockResolvedValue([a]);
  const other = {
    ...devGroup,
    id: "729e3541-b456-4f97-b5b6-6bff387951dd",
    name: "接口调试",
  };
  service.Services.mockResolvedValue({
    ...groupConfig,
    groups: [devGroup, other],
  });
  service.ServiceStates.mockResolvedValue({
    version: 1,
    states: [state, apiState],
  });
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  click("展开 alpha");
  service.ServiceStates.mockResolvedValue({ version: 2, states: [apiState] });
  await act(async () => click("停止 pnpm dev"));
  for (const group of [devGroup, other]) {
    screen.getByLabelText("启动服务组 " + group.name);
    screen.getByLabelText("停止服务组 " + group.name);
  }
  service.StopGroup.mockResolvedValueOnce([results[0], results[0]]);
  await act(async () => click("停止服务组 接口调试"));
  expect(service.StopGroup.mock.calls).toEqual([[a.id, other.id]]);
  screen.getByText(/服务组操作结果无效/);
  expect(service.StopService).toHaveBeenCalledTimes(1);
});

it("拒绝重复成员和来自其他工作区的引用", async () => {
  service.List.mockResolvedValue([a]);
  service.Services.mockResolvedValueOnce({
    ...groupConfig,
    groups: [{ ...devGroup, serviceIds: [serviceID, serviceID] }],
  }).mockResolvedValueOnce({ ...groupConfig, services: [definition] });
  render(<WorkspaceView />);
  await screen.findByText(/服务组数据无效/);
  await act(async () => click("重试加载"));
  screen.getByText(/服务组数据无效/);
  expect(service.SaveServices).not.toHaveBeenCalled();
});

it("布局恢复前的简览选择保留，主面板重新显示时校准服务状态", async () => {
  let finish: (list: Workspace[]) => void = () => {};
  service.List.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<WorkspaceView />);
  await act(async () => handlers.get("desktop:open")?.({ data: b.id }));
  await act(async () => finish([a, b]));
  screen.getByText(b.path);
  await act(async () => handlers.get("desktop:open")?.({ data: "已移除" }));
  screen.getByText(b.path);
  service.ServiceStates.mockClear();
  await act(async () => handlers.get("desktop:show")?.({ data: null }));
  expect(service.ServiceStates).toHaveBeenCalledTimes(2);
  expect(service.OpenTerminal).not.toHaveBeenCalled();
});
it("应用设置保存中切换工作区，失败后仍可返回重试，不改工作区 Shell", async () => {
  service.List.mockResolvedValue([a, b]);
  let fail = () => {};
  service.SaveAppSettings.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = () => reject(new Error("不可执行"));
      }),
  );
  render(<WorkspaceView />);
  await screen.findByText(a.path);
  click("应用设置");
  fill("应用默认 Shell", "/bin/sh");
  click("保存");
  click("返回工作区");
  await act(async () => click(b.name));
  await act(async () => fail());
  screen.getByText(b.path);
  expect(screen.queryByText(/不可执行/)).toBeNull();
  click("应用设置");
  screen.getByText(/不可执行/);
  screen.getByDisplayValue("/bin/sh");
  await act(async () => click("保存"));
  expect(service.SaveAppSettings.mock.calls).toEqual(
    Array(2).fill([
      { appShell: { version: 0, shell: "/bin/sh" }, logLimits: null },
    ]),
  );
  click("返回工作区");
  screen.getByText(b.path);
  screen.getByText("继承应用默认 Shell");
  expect(service.SaveConfig).not.toHaveBeenCalled();
});

it("没有工作区也可从菜单打开独立应用设置，选择器取消保留路径，隐藏不提交", async () => {
  service.List.mockResolvedValue([]);
  render(<WorkspaceView />);
  await screen.findByText("选择目录");
  await act(async () => handlers.get("desktop:settings")?.({ data: null }));
  screen.getByRole("heading", { name: "应用设置" });
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.blur(fill("应用默认 Shell", "/bin/sh"));
  service.ChooseFile.mockResolvedValueOnce("");
  await act(async () => click("选择应用默认 Shell"));
  screen.getByDisplayValue("/bin/sh");
  await act(async () => handlers.get("desktop:hide")?.({ data: null }));
  expect(service.SaveAppSettings).not.toHaveBeenCalled();
  await act(async () => click("保存"));
  expect(service.SaveAppSettings).toHaveBeenCalledWith({
    appShell: { version: 0, shell: "/bin/sh" },
    logLimits: null,
  });
  click("返回工作区");
  expect(screen.queryByLabelText("应用默认 Shell")).toBeNull();
});

it("从简览切换工作区时不沿用原工作区的定位请求", async () => {
  service.List.mockResolvedValue([a, b]);
  service.Layout.mockResolvedValue({
    sidebarOpen: true,
    sidebarWidth: 260,
    selected: a.id,
    views: [
      {
        id: b.id,
        expanded: false,
        active: "shell",
        tabs: [{ target: "shell", pinned: false, scrollTop: 123 }],
      },
    ],
  });
  render(<WorkspaceView />);
  await screen.findByText(a.path);
  click("展开 alpha");
  click(a.name);
  await act(async () => handlers.get("desktop:open")?.({ data: b.id }));
  screen.getByText(b.path);
  expect(screen.getByRole("tabpanel").scrollTop).toBe(123);
});

it("服务日志默认关闭，提示回显风险，保存失败可重试且不启动服务", async () => {
  service.List.mockResolvedValue([a]);
  service.Services.mockResolvedValue({
    version: 0,
    environment,
    groups: [],
    services: [definition],
  });
  service.SaveServices.mockRejectedValueOnce(
    new Error("无法写入"),
  ).mockImplementation(async (_, c) => ({ ...c, version: c.version + 1 }));
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  click("编辑服务 pnpm dev");
  click("高级配置");
  const field = screen.getByRole("checkbox", { name: "保存服务日志" });
  expect(field.getAttribute("aria-checked")).toBe("false");
  screen.getByText(/终端回显可能包含密码/);
  fireEvent.click(field);
  await act(async () => fireEvent.blur(field));
  expect(service.SaveServices).not.toHaveBeenCalled();
  click("保存");
  await screen.findByText(/无法写入/);
  expect(field.getAttribute("aria-checked")).toBe("true");
  await act(async () => click("保存"));
  expect(service.SaveServices).toHaveBeenLastCalledWith(
    a.id,
    expect.objectContaining({ services: [{ ...definition, saveLogs: true }] }),
  );
  expect(service.StartService).not.toHaveBeenCalled();
});

it("历史日志仅按需展示纯文本，切换工作区忽略旧读取，失败可重试", async () => {
  service.List.mockResolvedValue([a, b]);
  service.Services.mockResolvedValue({
    version: 0,
    environment,
    groups: [],
    services: [definition],
  });
  let finish: (value: string) => void = () => {};
  service.ServiceLog.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  )
    .mockRejectedValueOnce(new Error("日志不可读"))
    .mockResolvedValueOnce("<b>服务输出</b>");
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  expect(service.ServiceLog).not.toHaveBeenCalled();
  click("查看历史日志");
  expect(service.ServiceLog).toHaveBeenCalledWith(a.id, serviceID);
  screen.getByRole("dialog", { name: "历史日志" });
  await act(async () => handlers.get("desktop:open")?.({ data: b.id }));
  screen.getByText(b.path);
  click("查看历史日志");
  await screen.findByText(/日志不可读/);
  await act(async () => click("重试读取日志"));
  expect(service.ServiceLog).toHaveBeenLastCalledWith(b.id, serviceID);
  await act(async () => finish("旧工作区内容"));
  expect(screen.queryByText("旧工作区内容")).toBeNull();
  expect(screen.getByText("<b>服务输出</b>").tagName).toBe("PRE");
  click("关闭");
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("应用日志限制拒绝非法值，退出不提交，显式保存失败保留编辑并按版本重试", async () => {
  service.List.mockResolvedValue([a]);
  service.SaveAppSettings.mockRejectedValueOnce(new Error("无法保存策略"));
  render(<WorkspaceView />);
  await screen.findByText(a.path);
  click("应用设置");
  expect(screen.queryByRole("tab")).toBeNull();
  screen.getByDisplayValue("7");
  screen.getByDisplayValue("100");
  fill("保留天数", "3651");
  expect(
    screen.getByRole("button", { name: "保存" }).matches(":disabled"),
  ).toBe(true);
  await act(async () => exit());
  expect(service.FinishFlush).toHaveBeenCalledWith("1", false);
  expect(service.SaveAppSettings).not.toHaveBeenCalled();
  fill("保留天数", "14");
  fill("单服务容量（MB）", "120");
  await act(async () => exit("2"));
  expect(service.FinishFlush).toHaveBeenCalledWith("2", false);
  expect(service.SaveAppSettings).not.toHaveBeenCalled();
  await act(async () => click("保存"));
  screen.getByText(/无法保存策略/);
  await act(async () => click("保存"));
  expect(service.SaveAppSettings.mock.calls).toEqual(
    Array(2).fill([
      {
        appShell: null,
        logLimits: { days: 14, maxMB: 120, version: 0 },
      },
    ]),
  );
  fill("保留天数", "20");
  await act(async () => click("保存"));
  expect(service.SaveAppSettings).toHaveBeenLastCalledWith({
    appShell: null,
    logLimits: { days: 20, maxMB: 120, version: 1 },
  });
});

it("无工作区时仍提示待清理，迟到的初始化不能覆盖事件，重试失败后可再次清理", async () => {
  service.List.mockResolvedValue([]);
  let finish: (v: string) => void = () => {};
  service.LogWarning.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  service.RetryLogCleanup.mockRejectedValueOnce(
    new Error("清理失败"),
  ).mockResolvedValueOnce("");
  render(<WorkspaceView />);
  await screen.findByText("选择目录");
  await act(async () =>
    handlers.get("logs:warning")?.({ data: "有旧日志待清理" }),
  );
  await act(async () => finish(""));
  screen.getByText(/有旧日志待清理/);
  click("重试日志清理");
  await screen.findByText(/清理失败/);
  await act(async () => click("重试日志清理"));
  expect(screen.queryByRole("alert")).toBeNull();
});

it("日志限制暂停、失焦和切换不触发写入，取消恢复上次保存的数值", async () => {
  service.List.mockResolvedValue([]);
  render(<WorkspaceView />);
  await screen.findByText("选择目录");
  await act(async () => handlers.get("desktop:settings")?.({ data: null }));
  const days = screen.getByLabelText("保留天数");
  vi.useFakeTimers();
  try {
    fireEvent.change(days, { target: { value: "1" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(service.SaveAppSettings).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
  fireEvent.change(days, { target: { value: "14" } });
  await act(async () => fireEvent.blur(days));
  click("返回工作区");
  expect(service.SaveAppSettings).not.toHaveBeenCalled();
  click("应用设置");
  screen.getByDisplayValue("14");
  fill("单服务容量（MB）", "150");
  await act(async () => click("取消"));
  screen.getByDisplayValue("7");
  screen.getByDisplayValue("100");
  expect(service.SaveAppSettings).not.toHaveBeenCalled();
});

vi.mock("../vcs/VCSPage", () => ({
  default: ({ id }: { id: string }) => <span>历史 · {id}</span>,
}));
it("新建版本标签保留配置预览，同工作区复用，恢复时只挂载活动工作区的版本页", async () => {
  service.List.mockResolvedValue([a, b]);
  const page = render(<WorkspaceView />);
  await screen.findByText(a.path);
  for (let i = 0; i < 2; i++) {
    fireEvent.keyDown(screen.getByRole("button", { name: "新建标签" }), {
      key: "Enter",
    });
    fireEvent.click(await screen.findByRole("menuitem", { name: "版本管理" }));
    await screen.findByText("历史 · 1");
  }
  screen.getByRole("tab", { name: "版本管理", selected: true });
  screen.getByRole("tab", { name: "工作区配置", selected: false });
  expect(service.SaveLayout.mock.calls.at(-1)?.[0].views?.[0]?.tabs).toEqual([
    { target: "workspace", pinned: false, scrollTop: 0 },
    { target: "vcs", pinned: true, scrollTop: 0 },
  ]);
  page.unmount();
  service.Layout.mockResolvedValue({
    sidebarOpen: true,
    sidebarWidth: 260,
    selected: b.id,
    views: [a, b].map(({ id }) => ({
      id,
      active: "vcs",
      expanded: false,
      tabs: [{ target: "vcs", pinned: true, scrollTop: 0 }],
    })),
  });
  render(<WorkspaceView />);
  await screen.findByText("历史 · 2");
  expect(screen.queryByText("历史 · 1")).toBeNull();
  await act(async () => handlers.get("desktop:open")?.({ data: a.id }));
  await screen.findByText("历史 · 1");
  expect(screen.queryByText("历史 · 2")).toBeNull();
  click("关闭 版本管理");
  expect(screen.queryByText("历史 · 1")).toBeNull();
  expect(service.OpenTerminal).not.toHaveBeenCalled();
});

it("标签溢出时滚轮横移，宽度变化后只在标签栏内显示活动项", async () => {
  let resizeTabs: (() => void) | undefined;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      callback: () => void;
      constructor(callback: () => void) {
        this.callback = callback;
      }
      observe(element: Element) {
        if (element.matches('[role="tablist"]')) resizeTabs = this.callback;
      }
      unobserve() {}
      disconnect() {}
    },
  );
  service.List.mockResolvedValue([a]);
  render(<WorkspaceView />);
  await screen.findByText("继承应用默认 Shell");
  const list = screen.getByRole("tablist", { name: "工作区标签" });
  const active = screen.getByRole("tab", { selected: true }).parentElement;
  if (!active || !resizeTabs) throw new Error("未监听活动标签尺寸");
  fireEvent.wheel(list, { deltaY: 20 });
  expect(list.scrollLeft).toBe(0);
  Object.defineProperties(list, {
    clientWidth: { value: 200 },
    scrollWidth: { value: 600 },
  });
  fireEvent.wheel(list, { deltaY: 50 });
  fireEvent.wheel(list, { deltaX: 10, deltaY: 5 });
  fireEvent.wheel(list, { ctrlKey: true, deltaY: 5 });
  expect(list.scrollLeft).toBe(50);

  vi.spyOn(list, "getBoundingClientRect").mockReturnValue(
    new DOMRect(100, 0, 200, 32),
  );
  vi.spyOn(active, "getBoundingClientRect")
    .mockReturnValueOnce(new DOMRect(250, 2, 100, 28))
    .mockReturnValueOnce(new DOMRect(75, 2, 100, 28));
  resizeTabs();
  expect(list.scrollLeft).toBe(100);
  resizeTabs();
  expect(list.scrollLeft).toBe(75);
  expect(list.scrollTop).toBe(0);
  expect(document.documentElement.scrollLeft).toBe(0);
});
