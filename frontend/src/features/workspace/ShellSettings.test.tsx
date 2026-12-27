// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Settings, useAppShell } from "./AppShell";
import type { Editors } from "./useExitFlush";

const api = vi.hoisted(() => ({
  AppShell: async () => ({ version: 0, shell: "/bin/sh" }),
  LogLimits: async () => ({ version: 2, days: 7, maxMB: 100 }),
  SaveAppShell: vi.fn(async () => ({ version: 1, shell: "/bin/zsh" })),
  SaveLogLimits: vi.fn(async () => ({ version: 3, days: 3, maxMB: 100 })),
  ChooseFile: vi.fn(async () => ""),
}));
vi.mock("../../../bindings/workbench/internal/desktop", () => ({
  WorkspaceService: api,
}));
vi.mock("../../runtime", () => ({ Events: {} }));
it("全局设置只提交显式保存，部分失败后取消回到各项最后保存值", async () => {
  const editors: Editors = new Map();
  function Page() {
    const shell = useAppShell(editors);
    return (
      <Settings shell={shell} disabled={false} back={() => {}} exitError="" />
    );
  }
  const { unmount } = render(<Page />);
  const shell = await screen.findByDisplayValue("/bin/sh");
  const days = screen.getByLabelText("保留天数");
  fireEvent.change(shell, { target: { value: "/bin/zsh" } });
  fireEvent.blur(shell);
  await act(async () =>
    fireEvent.click(screen.getByLabelText("选择应用默认 Shell")),
  );
  screen.getByDisplayValue("/bin/zsh");
  fireEvent.change(days, { target: { value: "3" } });
  fireEvent.blur(days);
  await Promise.all([...editors.values()].map((editor) => editor.flush()));
  expect(api.SaveAppShell).not.toHaveBeenCalled();
  expect(api.SaveLogLimits).not.toHaveBeenCalled();
  api.SaveLogLimits.mockRejectedValueOnce(new Error("日志写入失败"));
  await act(async () => fireEvent.click(screen.getByText("保存")));
  screen.getByText(/日志写入失败/);
  expect(api.SaveAppShell).toHaveBeenCalledWith({
    version: 0,
    shell: "/bin/zsh",
  });
  expect(api.SaveLogLimits).toHaveBeenCalledWith({
    version: 2,
    days: 3,
    maxMB: 100,
  });
  screen.getByDisplayValue("3");
  fireEvent.click(screen.getByText("取消"));
  screen.getByDisplayValue("/bin/zsh");
  screen.getByDisplayValue("7");
  expect(api.SaveLogLimits).toHaveBeenCalledTimes(1);
  unmount();
});
