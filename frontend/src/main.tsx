import { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import "./style.css";

const root = createRootRoute();
const router = createRouter({
  history: createHashHistory(),
  routeTree: root.addChildren([
    createRoute({
      getParentRoute: () => root,
      path: "/",
      component: lazy(async () => ({
        default: (await import("./features/workspace/WorkspaceView"))
          .WorkspaceView,
      })),
    }),
    createRoute({
      getParentRoute: () => root,
      path: "/tray",
      component: lazy(() => import("./features/panel/Panel")),
    }),
  ]),
});

createRoot(document.getElementById("root")!).render(
  <Suspense>
    <RouterProvider router={router} />
  </Suspense>,
);
