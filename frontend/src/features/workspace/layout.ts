import { useEffect, useReducer, useRef, useState } from "react";
import {
  WorkspaceService,
  type Layout,
} from "../../../bindings/workbench/internal/desktop";
import type { Tab, View } from "../../../bindings/workbench/internal/store";

export type Target =
  "workspace" | "shell" | `config:${string}` | `group:${string}`;
export type ConfigTab = Tab & { target: Target };
export type TerminalTarget = `terminal:${string}`;
type TerminalTab = Tab & { target: TerminalTarget };
export type ServiceTarget = `service:${string}`;
type ServiceTab = Tab & { target: ServiceTarget };
type WorkspaceTab =
  ConfigTab | TerminalTab | ServiceTab | (Tab & { target: "vcs" });
export function isConfig(tab: WorkspaceTab): tab is ConfigTab {
  return !isService(tab) && !isTerminal(tab) && tab.target !== "vcs";
}
export function isService(tab: WorkspaceTab): tab is ServiceTab {
  return tab.target.startsWith("service:");
}
export type WorkspaceViewState = Omit<View, "tabs"> & { tabs: WorkspaceTab[] };
export function isTerminal(tab: WorkspaceTab): tab is TerminalTab {
  return tab.target.startsWith("terminal:");
}
type State = Omit<Layout, "views"> & { views: WorkspaceViewState[] };

function validTab(tab: Tab): tab is WorkspaceTab {
  return (
    !!tab &&
    (tab.target === "workspace" ||
      tab.target === "shell" ||
      (tab.target === "vcs" && tab.pinned) ||
      (typeof tab.target === "string" &&
        /^(terminal|service|config|group):[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
          tab.target,
        ) &&
        (tab.pinned ||
          tab.target.startsWith("config:") ||
          tab.target.startsWith("group:")))) &&
    typeof tab.pinned === "boolean" &&
    Number.isSafeInteger(tab.scrollTop) &&
    tab.scrollTop >= 0
  );
}

function validView(view: View): view is WorkspaceViewState {
  return (
    !!view &&
    typeof view.id === "string" &&
    !!view.id &&
    typeof view.expanded === "boolean" &&
    Array.isArray(view.tabs) &&
    view.tabs.every(validTab) &&
    new Set(view.tabs.map((t) => t.target)).size === view.tabs.length &&
    view.tabs.filter((t) => !t.pinned).length <= 1 &&
    (view.tabs.length
      ? view.tabs.some((t) => t.target === view.active)
      : view.active === "")
  );
}

export function validateLayout(layout: Layout): State {
  if (
    !layout ||
    typeof layout.selected !== "string" ||
    typeof layout.sidebarOpen !== "boolean" ||
    !Number.isInteger(layout.sidebarWidth) ||
    layout.sidebarWidth < 160 ||
    layout.sidebarWidth > 640 ||
    !Array.isArray(layout.views) ||
    !layout.views.every(validView) ||
    new Set(layout.views.map((v) => v.id)).size !== layout.views.length
  ) {
    throw new Error("工作区布局无效");
  }
  // 旧布局会为每个固定的配置项保存独立标签，优先保留当前阅读位置。
  const views = layout.views.map((view) => {
    const configs = view.tabs.filter(isConfig);
    if (configs.length < 2) return view;
    const keep =
      configs.find((tab) => tab.target === view.active) ?? configs[0];
    return {
      ...view,
      tabs: view.tabs
        .filter((tab) => !isConfig(tab) || tab === keep)
        .map((tab) => (tab === keep ? { ...tab, pinned: true } : tab)),
    };
  });
  return { ...layout, views };
}

type Action =
  | { type: "restore"; layout: State }
  | { type: "remove" | "select"; id: string }
  | { type: "toggleSidebar" }
  | { type: "resize"; width: number }
  | { type: "expand"; id: string }
  | { type: "open"; id: string; target: Target; pin?: boolean }
  | { type: "vcs"; id: string; target: "vcs" }
  | { type: "terminal"; id: string; target: TerminalTarget | ServiceTarget }
  | { type: "missing" | "activate" | "close"; id: string; target: string }
  | { type: "scroll"; id: string; target: string; top: number };

export function viewFor(layout: State, id: string): WorkspaceViewState {
  return (
    layout.views.find((v) => v.id === id) ?? {
      id,
      expanded: false,
      active: "workspace",
      tabs: [{ target: "workspace", pinned: false, scrollTop: 0 }],
    }
  );
}

function reduce(layout: State, action: Action): State {
  switch (action.type) {
    case "restore":
      return action.layout;
    case "select":
      return { ...layout, selected: action.id };
    case "remove":
      return {
        ...layout,
        selected: layout.selected === action.id ? "" : layout.selected,
        views: layout.views.filter((v) => v.id !== action.id),
      };
    case "toggleSidebar":
      return { ...layout, sidebarOpen: !layout.sidebarOpen };
    case "resize":
      return {
        ...layout,
        sidebarWidth: Math.max(160, Math.min(640, Math.round(action.width))),
      };
  }
  const { id } = action;
  const view = viewFor(layout, id);
  let { active, expanded } = view;
  const tabs = [...view.tabs];
  let selected = layout.selected;
  switch (action.type) {
    case "expand":
      expanded = !expanded;
      break;
    case "open": {
      selected = id;
      active = action.target;
      const index = tabs.findIndex(isConfig);
      const previous = tabs[index];
      tabs[index === -1 ? tabs.length : index] = {
        target: action.target,
        pinned: !!action.pin || !!previous?.pinned,
        scrollTop: previous?.target === action.target ? previous.scrollTop : 0,
      };
      break;
    }
    case "vcs":
    case "terminal":
      selected = id;
      active = action.target;
      if (!tabs.some((tab) => tab.target === active))
        tabs.push({ target: action.target, pinned: true, scrollTop: 0 });
      break;
    case "activate":
      if (!tabs.some((t) => t.target === action.target)) return layout;
      active = action.target;
      break;
    case "missing":
    case "close": {
      const index = tabs.findIndex((t) => t.target === action.target);
      if (index === -1) return layout;
      if (action.type === "missing" && isConfig(tabs[index])) {
        tabs[index] = { ...tabs[index], target: "workspace", scrollTop: 0 };
        if (active === action.target) active = "workspace";
        break;
      }
      tabs.splice(index, 1);
      if (active === action.target)
        active = tabs[index]?.target ?? tabs[index - 1]?.target ?? "";
      break;
    }
    case "scroll": {
      const index = tabs.findIndex((t) => t.target === action.target);
      const scrollTop = Math.max(0, Math.round(action.top));
      if (index === -1 || tabs[index].scrollTop === scrollTop) return layout;
      tabs[index] = { ...tabs[index], scrollTop };
    }
  }
  return {
    ...layout,
    selected,
    views: [
      ...layout.views.filter((v) => v.id !== id),
      { id, active, expanded, tabs },
    ],
  };
}

export function useLayout() {
  const [layout, dispatch] = useReducer(reduce, {
    selected: "",
    sidebarOpen: true,
    sidebarWidth: 260,
    views: [],
  });
  const restored = useRef<State | undefined>(undefined);
  const [saveError, setSaveError] = useState("");
  const [retry, retrySave] = useReducer((n) => n + 1, 0);
  const queue = useRef(Promise.resolve(true));

  useEffect(() => {
    if (!restored.current || layout === restored.current) return;
    // 拖动、滚动期间只排队最新的快照，写入按顺序完成。
    let stale = false;
    queue.current = queue.current.then(async () => {
      if (stale) return true;
      try {
        await WorkspaceService.SaveLayout(layout);
        if (!stale) setSaveError("");
        return true;
      } catch (err) {
        if (!stale) setSaveError("保存布局失败 · " + String(err));
        return false;
      }
    });
    return () => {
      stale = true;
    };
  }, [layout, retry]);
  return {
    layout,
    dispatch,
    restored,
    saveError,
    retrySave,
    layoutWrites: queue,
  };
}
