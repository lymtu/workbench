// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Workspace } from "../../../bindings/workbench/internal/desktop";
import { WorkspaceView } from "./WorkspaceView";

const service = vi.hoisted(() => ({
  List: vi.fn<() => Promise<Workspace[] | null>>(),
  Add: vi.fn<() => Promise<Workspace | null>>(),
  Relocate: vi.fn<(id: string) => Promise<Workspace | null>>(),
  Remove: vi.fn<(id: string) => Promise<void>>(),
}));
vi.mock("../../../bindings/workbench/internal/desktop", () => ({
  WorkspaceService: service,
}));
afterEach(() => {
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
  click("移除引用");
  click("取消");
  expect(service.Remove).not.toHaveBeenCalled();
  click("移除引用");
  click("确认移除");
  expect((await screen.findByRole("alert")).textContent).toContain("写入失败");
  screen.getByText(b.path);
  click("移除引用");
  click("确认移除");
  await screen.findByText(a.path);
  expect(service.Remove.mock.calls).toEqual([[b.id], [b.id]]);
  expect(screen.queryByText(b.path)).toBeNull();
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
});
