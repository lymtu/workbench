// @vitest-environment jsdom
import { renderHook, act } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useLayout, validateLayout } from "./layout";

vi.mock("../../../bindings/workbench/internal/desktop", () => ({
  WorkspaceService: {},
}));

it("旧配置标签合并并保留活动滚动位置，重新定位保持固定且不替换版本标签", () => {
  const id = "demo";
  const layout = validateLayout({
    sidebarOpen: true,
    sidebarWidth: 200,
    selected: id,
    views: [
      {
        id,
        expanded: true,
        active: "shell",
        tabs: [
          { target: "workspace", pinned: true, scrollTop: 2 },
          { target: "vcs", pinned: true, scrollTop: 0 },
          { target: "shell", pinned: false, scrollTop: 82 },
        ],
      },
    ],
  });
  expect(layout.views[0].tabs).toEqual([
    { target: "vcs", pinned: true, scrollTop: 0 },
    { target: "shell", pinned: true, scrollTop: 82 },
  ]);
  const { result, unmount } = renderHook(useLayout);
  const { dispatch } = result.current;
  const target = "config:23456789-aaaa-4aaa-8aaa-aabbccddeeff";
  act(() => {
    dispatch({ type: "restore", layout });
    dispatch({ type: "open", id, target });
    dispatch({ type: "activate", id, target: "vcs" });
    dispatch({ type: "missing", id, target });
  });
  expect(result.current.layout.views[0]).toEqual({
    id,
    expanded: true,
    active: "vcs",
    tabs: [
      { target: "vcs", pinned: true, scrollTop: 0 },
      { target: "workspace", pinned: true, scrollTop: 0 },
    ],
  });
  unmount();
});
