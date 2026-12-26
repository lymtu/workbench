// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import type { TraySnapshot } from "../../../bindings/workbench/internal/desktop";
import type { Snapshot } from "../../../bindings/workbench/internal/service";
import Panel from "./Panel";

const api = vi.hoisted(() => ({
  TraySnapshot: vi.fn<() => Promise<TraySnapshot>>(),
  ServiceStates: vi.fn<() => Promise<Snapshot>>(),
  StartService: vi.fn(),
  StopService: vi.fn(),
  StartGroup: vi.fn(),
  StopGroup: vi.fn(),
  ShowMain: vi.fn(),
  Quit: vi.fn(),
}));
vi.mock("../../../bindings/workbench/internal/desktop", () => ({
  WorkspaceService: api,
}));
const events = vi.hoisted(
  () => new Map<string, (event: { data: unknown }) => void>(),
);
vi.mock("../../runtime", () => ({
  Events: {
    On(name: string, handler: (event: { data: unknown }) => void) {
      events.set(name, handler);
      return () => events.delete(name);
    },
  },
}));
const a = "690f3934-cd50-4c76-a539-09c2db8ec49f";
const b = "954cbb62-78ff-438d-8173-edcf98dc0424";
const group = "08c43709-7886-4d86-9ad2-b1399d1f0d40";
const row = {
  id: "alpha",
  name: "示例",
  available: true,
  services: [
    { id: a, command: "web" },
    { id: b, command: "api" },
  ],
  groups: [{ id: group, name: "开发", serviceIds: [a, b] }],
};
const running = {
  id: a,
  runId: "run",
  runStart: 0,
  title: "web",
  status: "running",
  error: "",
  exitCode: null,
  retries: 0,
  warnings: [],
};
beforeEach(() => {
  api.TraySnapshot.mockResolvedValue({ version: 1, workspaces: [row] });
  api.ServiceStates.mockResolvedValue({ version: 3, states: [running] });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  expect(events.size).toBe(0);
});
function click(name: string) {
  return act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
}
function emit(name: string, data?: unknown) {
  return act(async () => events.get(name)?.({ data }));
}

it("部分运行时提供两种组操作，展开与启停都不唤起主面板", async () => {
  render(<Panel />);
  await screen.findByText("1 运行中");
  expect(events.has("workspace:flush")).toBe(false);
  await click("展开 示例");
  await click("停止 web");
  expect(api.StopService).toHaveBeenCalledWith("alpha", a);
  await click("启动 api");
  expect(api.StartService).toHaveBeenCalledWith("alpha", b);
  api.StartGroup.mockResolvedValue([
    { serviceId: a, error: "" },
    { serviceId: b, error: "目录已移走" },
  ]);
  await click("启动服务组 开发");
  expect(api.StartGroup).toHaveBeenCalledWith("alpha", group);
  screen.getByText("目录已移走");
  screen.getByLabelText("服务异常");
  api.ServiceStates.mockResolvedValueOnce({
    version: 4,
    states: [running, { ...running, id: b, runId: "api" }],
  });
  await emit("service:changed", { workspaceId: "alpha", version: 4 });
  expect(screen.queryByText("目录已移走")).toBeNull();
  api.StopGroup.mockResolvedValue([
    { serviceId: a, error: "" },
    { serviceId: b, error: "" },
  ]);
  await click("停止服务组 开发");
  expect(api.StopGroup).toHaveBeenCalledWith("alpha", group);
  expect(api.ShowMain).not.toHaveBeenCalled();
  await click("示例");
  expect(api.ShowMain).toHaveBeenCalledWith("alpha");
  await click("打开主面板");
  expect(api.ShowMain).toHaveBeenLastCalledWith("");
  await click("退出 Workbench");
  expect(api.Quit).toHaveBeenCalledOnce();
});
it("先订阅并合并连续通知，拒绝较早状态，重新显示时校准未送达的变化", async () => {
  let finish: (s: TraySnapshot) => void = () => {};
  api.TraySnapshot.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<Panel />);
  await act(async () => {
    events.get("workspace:changed")?.({ data: null });
    events.get("workspace:changed")?.({ data: null });
    finish({ version: 0, workspaces: [] });
  });
  expect(api.TraySnapshot).toHaveBeenCalledTimes(2);
  await emit("service:changed", { workspaceId: "alpha", version: 2 });
  expect(api.ServiceStates).toHaveBeenCalledOnce();
  api.ServiceStates.mockResolvedValueOnce({ version: 2, states: [] });
  await emit("service:changed", { workspaceId: "alpha", version: 4 });
  screen.getByText("1 运行中");
  api.ServiceStates.mockResolvedValueOnce({ version: 5, states: [] });
  await emit("tray:show");
  screen.getByText("0 运行中");
  api.TraySnapshot.mockResolvedValueOnce({ version: 2, workspaces: [] });
  await emit("workspace:changed");
  screen.getByText("请在主面板添加工作区");
});
it("无效成员不能覆盖已读列表，重试成功后恢复启停", async () => {
  render(<Panel />);
  await screen.findByText("示例");
  await click("展开 示例");
  api.TraySnapshot.mockResolvedValueOnce({
    version: 2,
    workspaces: [{ ...row, services: [] }],
  });
  await click("刷新");
  screen.getByRole("alert");
  await click("停止 web");
  expect(api.StopService).not.toHaveBeenCalled();
  await click("刷新");
  await click("停止 web");
  expect(api.StopService).toHaveBeenCalledOnce();
});
