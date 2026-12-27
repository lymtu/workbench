# 界面组件与主题

[主窗口](workspace-ui.md)和[菜单栏简览](panel.md)共用 [shadcn/ui 组件](../../frontend/src/components/ui/)和[全局样式](../../frontend/src/style.css)。[组件配置](../../frontend/components.json)使用 New York 样式，TypeScript 和 Vite 都将 `@/` 指向 `frontend/src/`。组件源码来自 shadcn/ui 的 New York v4 注册表，保留 [MIT 许可](../../frontend/src/components/ui/LICENSE.md)，按组件引入 Radix 依赖。

## 样式与交互

- 全局样式定义系统字体、控件尺寸、背景、文字和状态色。界面跟随系统浅色或深色外观。启用减少动态效果时，带有 `data-slot` 的组件关闭过渡和动画。
- [按钮](../../frontend/src/components/ui/button.tsx)通过 `variant` 和 `size` 设置外观。[cn](../../frontend/src/lib/utils.ts)合并条件样式和调用方传入的 Tailwind 类名。菜单、对话框和选择框由 Radix 管理键盘导航和焦点。
- [SelectField](../../frontend/src/components/ui/select.tsx)接收字符串值与选项列表。空字符串可以表示实际配置项。没有匹配项时显示占位内容，组件不会主动修改配置。调用方负责保存选中值。
- 按钮、链接、输入控件和标签页触发器声明为 Wails 非拖拽区。

## 验证

运行 `npm --prefix frontend test` 和 `npm --prefix frontend run build`。[选择框测试](../../frontend/src/components/ui/select.test.tsx)覆盖键盘选择、空值、禁用项和未匹配值。浅深外观、窗口拖拽和系统动态效果偏好需在桌面窗口验证。
