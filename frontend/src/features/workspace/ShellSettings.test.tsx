// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { AppSettings } from "../../../bindings/workbench/internal/store";
import { Settings, useAppShell } from "./AppShell";
import type { Editors } from "./useExitFlush";

const api = vi.hoisted(() => ({
  AppShell: vi.fn(async () => ({ version: 0, shell: "/bin/sh" })),
  LogLimits: vi.fn(async () => ({ version: 2, days: 7, maxMB: 100 })),
  SaveAppSettings: vi.fn<(update: AppSettings) => Promise<AppSettings>>(),
  ChooseFile: vi.fn(async () => ""),
}));
vi.mock("../../../bindings/workbench/internal/desktop", () => ({
  WorkspaceService: api,
}));
vi.mock("../../runtime", () => ({ Events: {} }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const update = {
  appShell: { version: 0, shell: "/bin/zsh" },
  logLimits: { version: 2, days: 3, maxMB: 100 },
};
const saved = {
  appShell: { ...update.appShell, version: 1 },
  logLimits: { ...update.logLimits, version: 3 },
};

function openSettings() {
  const editors: Editors = new Map();
  function Page() {
    const settings = useAppShell(editors);
    return (
      <Settings
        settings={settings}
        disabled={false}
        back={() => {}}
        exitError=""
      />
    );
  }
  render(<Page />);
  return () =>
    Promise.all([...editors.values()].map((editor) => editor.flush()));
}

function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function save() {
  return fireEvent.click(screen.getByText("保存"));
}

it("全局设置只提交显式保存，保存失败后取消恢复两个旧值", async () => {
  const flush = openSettings();
  const shell = await screen.findByDisplayValue("/bin/sh");
  change("应用默认 Shell", "/bin/zsh");
  fireEvent.blur(shell);
  await act(async () =>
    fireEvent.click(screen.getByLabelText("选择应用默认 Shell")),
  );
  screen.getByDisplayValue("/bin/zsh");
  change("保留天数", "3");
  fireEvent.blur(screen.getByLabelText("保留天数"));
  expect(await flush()).toEqual([false]);
  expect(api.SaveAppSettings).not.toHaveBeenCalled();
  api.SaveAppSettings.mockRejectedValueOnce(new Error("日志写入失败"));
  await act(async () => save());
  screen.getByText(/日志写入失败/);
  expect(api.SaveAppSettings.mock.calls).toEqual([[update]]);
  screen.getByDisplayValue("/bin/zsh");
  screen.getByDisplayValue("3");
  fireEvent.click(screen.getByText("取消"));
  screen.getByDisplayValue("/bin/sh");
  screen.getByDisplayValue("7");
  expect(await flush()).toEqual([true]);
  expect(api.SaveAppSettings).toHaveBeenCalledTimes(1);
});

it("退出等整批保存结果，失败重试沿用原版本，成功后两项版本一起递增", async () => {
  const flush = openSettings();
  await screen.findByDisplayValue("/bin/sh");
  change("应用默认 Shell", "/bin/zsh");
  change("保留天数", "3");
  for (const success of [false, true]) {
    let finish = () => {};
    api.SaveAppSettings.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          finish = () =>
            success ? resolve(saved) : reject(new Error("保存冲突"));
        }),
    );
    save();
    save();
    fireEvent.click(screen.getByText("取消"));
    change("保留天数", "4");
    screen.getByDisplayValue("3");
    const done = vi.fn();
    const pending = flush().then(done);
    await act(async () => {});
    expect(done).not.toHaveBeenCalled();
    await act(async () => {
      finish();
      await pending;
    });
    expect(done).toHaveBeenCalledWith([success]);
  }
  expect(api.SaveAppSettings.mock.calls).toEqual([[update], [update]]);
  expect(await flush()).toEqual([true]);
  change("应用默认 Shell", "");
  change("保留天数", "5");
  api.SaveAppSettings.mockResolvedValueOnce({
    appShell: { version: 2, shell: "" },
    logLimits: { version: 4, days: 5, maxMB: 100 },
  });
  await act(async () => save());
  expect(api.SaveAppSettings).toHaveBeenLastCalledWith({
    appShell: { version: 1, shell: "" },
    logLimits: { version: 3, days: 5, maxMB: 100 },
  });
  expect(await flush()).toEqual([true]);
});

it.each([null, update.logLimits, { ...saved.logLimits, days: 6 }])(
  "日志响应异常时不接受 Shell 新值 · %j",
  async (logLimits) => {
    openSettings();
    await screen.findByDisplayValue("/bin/sh");
    change("应用默认 Shell", "/bin/zsh");
    change("保留天数", "3");
    api.SaveAppSettings.mockResolvedValueOnce({ ...saved, logLimits });
    await act(async () => save());
    screen.getByText(/保存结果无效/);
    fireEvent.click(screen.getByText("取消"));
    screen.getByDisplayValue("/bin/sh");
    screen.getByDisplayValue("7");
  },
);

it("日志读取失败仍可单独保存 Shell，读取重试不影响已保存值", async () => {
  api.LogLimits.mockRejectedValueOnce(new Error("日志读取失败"));
  const flush = openSettings();
  await screen.findByText(/日志读取失败/);
  change("应用默认 Shell", "/bin/zsh");
  api.SaveAppSettings.mockResolvedValueOnce(saved);
  await act(async () => save());
  screen.getByText(/保存结果无效/);
  api.SaveAppSettings.mockResolvedValueOnce({
    appShell: saved.appShell,
    logLimits: null,
  });
  await act(async () => save());
  expect(api.SaveAppSettings).toHaveBeenLastCalledWith({
    appShell: update.appShell,
    logLimits: null,
  });
  expect(await flush()).toEqual([true]);
  await act(async () => fireEvent.click(screen.getByText("重试日志设置")));
  screen.getByDisplayValue("7");
  screen.getByDisplayValue("/bin/zsh");
});

it("单独保存日志时保留迟到的 Shell 读取结果", async () => {
  let load = () => {};
  api.AppShell.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        load = () => resolve({ version: 4, shell: "/bin/sh" });
      }),
  );
  let finish = () => {};
  api.SaveAppSettings.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ appShell: null, logLimits: saved.logLimits });
      }),
  );
  const flush = openSettings();
  await screen.findByDisplayValue("7");
  change("保留天数", "3");
  save();
  await act(async () => load());
  await act(async () => finish());
  screen.getByDisplayValue("/bin/sh");
  screen.getByDisplayValue("3");
  expect(api.SaveAppSettings.mock.calls).toEqual([
    [{ appShell: null, logLimits: update.logLimits }],
  ]);
  expect(await flush()).toEqual([true]);
});
