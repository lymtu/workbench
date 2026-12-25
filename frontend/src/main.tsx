import { createRoot } from "react-dom/client";
import {
  createHashHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { WorkspaceView } from "./features/workspace/WorkspaceView";
import "./style.css";

const router = createRouter({
  history: createHashHistory(),
  routeTree: createRootRoute({ component: WorkspaceView }),
});

createRoot(document.getElementById("root")!).render(
  <RouterProvider router={router} />,
);
