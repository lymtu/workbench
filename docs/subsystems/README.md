# 子系统索引

当前应用只有桌面入口和前端根页面，尚无独立的业务子系统。

- [桌面入口](../../main.go) 创建 Wails 窗口，通过内嵌的 `frontend/dist` 提供页面资源。
- [前端入口](../../frontend/src/main.tsx) 挂载 React 应用，根路由显示 Workbench。
