# 项目上下文

新会话先阅读 [交接说明](docs/session-handoff.md)。当前项目交付电脑端通用排班上传 Skill，源码在 `upload-work-schedule/`，发布物在 `dist/`。

当前 OpenSpec 变更为 `openspec/changes/add-local-schedule-upload-skill/`，从相邻 `sirloin` 项目同步，29/29 任务完成，尚未归档。原文中的历史相对路径以 `sirloin` 为基准，当前目录对应关系见交接说明。

维护代码时保持模块职责清晰、格式统一，为非直观业务规则补充注释。运行、构建、测试与打包命令见根 README。

用户已明确暂不处理旧 Sirloin 的单员工排班遗漏问题；除非用户重新提出，不继续该项排查或修复。已知现象和证据边界保留在交接说明中。
