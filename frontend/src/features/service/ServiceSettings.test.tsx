// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PathField } from "../workspace/PathField";
import { ServiceControls } from "./ServiceControls";
import { WorkspaceServices } from "./useServices";
import type { Draft } from "./configuration";

const api = vi.hoisted(() => ({
  SaveServices: vi.fn<(id: string, draft: Draft) => Promise<Draft>>(),
  ChooseFile: vi.fn<() => Promise<string>>(),
}));
vi.mock("../../../bindings/workbench/internal/desktop", () => ({
  WorkspaceService: api,
}));
vi.mock("../../runtime", () => ({ Events: {} }));

afterEach(cleanup);

it("服务停止后即使保留运行记录也只提供启动", () => {
  const book = new WorkspaceServices("workspace", vi.fn());
  const state = {
    id: "service",
    title: "dev",
    status: "stopped",
    runId: "last",
    runStart: 0,
    error: "",
    exitCode: null,
    retries: 0,
    warnings: [],
  };
  book.snapshot = { version: 1, states: new Map([[state.id, state]]) };
  const controls = () => (
    <ServiceControls book={book} id={state.id} disabled={false} />
  );
  const view = render(controls());
  screen.getByRole("button", { name: "启动" });
  expect(screen.queryByRole("button", { name: "重启" })).toBeNull();
  state.status = "running";
  view.rerender(controls());
  screen.getByRole("button", { name: "停止" });
  screen.getByRole("button", { name: "重启" });
});

it("选择文件时关闭编辑器，忽略迟到的路径", async () => {
  let resolve: (value: string) => void = () => {};
  api.ChooseFile.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const change = vi.fn();
  const field = render(
    <PathField
      label="服务 Shell"
      value=""
      onChange={change}
      placeholder="继承工作区 Shell"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "选择服务 Shell" }));
  field.unmount();
  await act(async () => resolve("/bin/sh"));
  expect(change).not.toHaveBeenCalled();
});

it("敏感变量不能从写入错误或异常响应回填到已保存配置", async () => {
  const book = new WorkspaceServices("workspace", vi.fn());
  const saved = {
    version: 1,
    services: [],
    groups: [],
    environment: { files: [], variables: [] },
  };
  book.saved = saved;
  const variable = {
    name: "TOKEN",
    value: "secret-value",
    isSet: false,
    sensitive: true,
  };
  const draft = { ...saved, environment: { files: [], variables: [variable] } };
  api.SaveServices.mockRejectedValueOnce(
    new Error("写入异常 " + variable.value),
  )
    .mockResolvedValueOnce({ ...draft, version: 2 })
    .mockResolvedValueOnce({
      ...draft,
      version: 2,
      environment: {
        files: [],
        variables: [{ ...variable, sensitive: false }],
      },
    });
  for (let attempt = 0; attempt < 3; attempt++) {
    const error = await book.save(draft);
    expect(error).toContain("保存服务配置失败");
    expect(error).not.toContain(variable.value);
    expect(book.saved).toBe(saved);
  }
});
