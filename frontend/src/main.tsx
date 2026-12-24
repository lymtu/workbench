import { createRoot } from "react-dom/client";
import {
  createHashHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import "./style.css";

const router = createRouter({
  history: createHashHistory(),
  routeTree: createRootRoute({
    component: () => (
      <main className="grid min-h-screen place-items-center">Workbench</main>
    ),
  }),
});

createRoot(document.getElementById("root")!).render(
  <RouterProvider router={router} />,
);
