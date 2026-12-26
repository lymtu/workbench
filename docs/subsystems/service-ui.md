# 服务与服务组界面

在[工作区配置](workspace-ui.md)中点击「添加服务」，输入启动命令即可启动。展开[高级配置](../../frontend/src/features/service/ServiceSettings.tsx)可输入或选择工作目录，指定 Shell、环境变量和自动重启策略。自动重启默认关闭，开启后可设 1–100 次重试和 1–86400 秒间隔。运行中修改启动配置不会重启进程，下次启动生效。删除前需停止服务并确认，保存成功才清除侧栏项及关联标签。

## 配置与保存

「应用设置 · 默认 Shell」在各工作区共用[同一份草稿](../../frontend/src/features/workspace/AppShell.tsx)。留空时读取工作台进程的 `SHELL`，该变量为空时使用 `/bin/zsh`。工作区和服务可以逐级覆盖。

[环境变量编辑器](../../frontend/src/features/service/EnvironmentFields.tsx)按添加顺序列出文件，工作区文件相对于工作区根目录，服务文件相对于服务工作目录。普通变量明文保存。填写敏感值时应先选择「敏感变量」或勾选「敏感」。密码框在失焦时提交，避免输入中途清空。写入成功后只显示已设置提示。修改敏感变量名后需重新填写值。

[工作区服务编辑器](../../frontend/src/features/service/useServices.ts)按工作区隔离，服务、服务组和两级环境配置共用版本及保存队列。有效编辑停止 400 毫秒或输入框失焦时自动提交。保存期间可继续输入，[回填逻辑](../../frontend/src/features/service/configuration.ts)按本地标识关联新服务和服务组 ID，保留之后修改的字段。失败时保留草稿，可重试保存或放弃本工作区尚未保存的服务及环境修改。启动及重启前等待应用、工作区 Shell 和服务配置保存，单独停止服务无需等待。

## 服务组

在[服务组配置区](../../frontend/src/features/service/GroupSettings.tsx)添加服务组并填写名称，从下拉列表添加同一工作区内已保存的服务。成员按钮定位到服务自身的配置。删除服务时一起清理组内引用。移除成员、添加成员和删除组都保留原服务及其运行状态。

[侧栏组行](../../frontend/src/features/service/GroupRow.tsx)显示运行数和成员总数。全部停止时显示启动，全部运行时显示停止，部分运行时两个按钮都显示。空组禁用启动。等待重试的成员不计入运行数，仍提供停止按钮。启停不切换工作区或标签。启动前等待配置保存，停止时若正在保存或成员已变动，也要先完成保存，避免按旧成员操作。

组按钮调用[后端组操作](service-runtime.md)，共享成员的保留规则由后端执行。每次操作完成重新读取运行状态，成员出错时在服务行和组内显示原因，可从服务行单独重试。

## 状态与终端

- 展开工作区，单击[服务行](../../frontend/src/features/service/ServiceControls.tsx)定位配置，双击固定。右侧启停按钮只操作对应服务。界面显示启动失败、退出码、文件警告和等待重试等状态。
- 主窗口和[菜单栏简览](panel.md)共用[运行状态与操作逻辑](../../frontend/src/features/service/ServiceRuntime.ts)，先订阅 `service:changed`，再按工作区读取运行状态。变化事件触发重读，合并在途通知并忽略旧版本。主窗口重新显示、聚焦、可见性变化、终端流重连和启停后也会校准。
- 「查看终端」打开或激活 `service:<服务 ID>`。[服务面板](../../frontend/src/features/service/ServicePanel.tsx)按运行 ID 连接[终端](terminal-ui.md)。关闭标签只释放视图，服务继续运行。进程退出后保留输出，可在原标签重启。新一轮使用新的运行 ID，从后端缓冲重新读取保留的历史输出及分隔线。根据快照中的字节偏移 `runStart` 区分历史和当前输出，回放历史期间禁止向新进程发送输入。冷启动只恢复标签，不执行命令。

## 验证

运行 `npm --prefix frontend test` 和 `npm --prefix frontend run build`。[组件测试](../../frontend/src/features/workspace/WorkspaceView.test.tsx)模拟桌面绑定，覆盖跨工作区操作、服务标签恢复、状态校准、草稿合并、敏感值写入与失败、删除后标签清理、服务组部分失败与补启、成员修改和组标签恢复。真实钥匙串授权、终端交互和重试计时需要配合桌面端验证。
