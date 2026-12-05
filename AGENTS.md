# 项目上下文

项目介绍、安装和使用见根 [README](README.md)。当前项目交付电脑端通用排班上传 Skill，源码在 `upload-work-schedule/`，发布物在 `dist/`。

OpenSpec 变更从相邻 `sirloin` 项目同步，含评审修复共 32/32 项任务完成，已归档至 `openspec/changes/archive/2026-12-05-add-local-schedule-upload-skill/`，三个能力规格已同步至 `openspec/specs/`。归档原文中的历史相对路径以 `sirloin` 为基准：后端源码从 `../sirloin/` 读取，前端源码在 `../sirloin-ui/`，其中 `../sirloin-skills/` 即当前项目。历史“仅提案、尚未实施”描述不代表当前状态；运行不依赖相邻项目。

维护代码时保持模块职责清晰、格式统一，为非直观业务规则补充注释。运行、构建、测试与打包命令见根 README。

用户已明确暂不处理旧 Sirloin 的单员工排班遗漏问题；除非用户重新提出，不继续该项排查或修复。此前仅复现旧解析器遇空行或“休息”行会中断读取，未取得原始失败 Excel，未确认该员工的具体根因；不能通过真实补传诊断。
