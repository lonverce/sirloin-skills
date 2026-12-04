# sirloin-skills

新 Agent 会话先读 [交接说明](docs/session-handoff.md)。当前 [OpenSpec 提案](openspec/changes/add-local-schedule-upload-skill/proposal.md) 已同步至本项目，29/29 任务完成，尚未归档。

电脑端 Agent 的门店排班上传 Skill：见 [使用指令](upload-work-schedule/SKILL.md) 与 [安装指南](upload-work-schedule/references/hosts.md)。

发布物位于 `dist/upload-work-schedule/` 和 `dist/upload-work-schedule-1.0.0.zip`。员工安装锁定运行依赖即可使用，无需编译 TypeScript。

维护者：在 `upload-work-schedule/` 运行 `npm ci`、`npm run build`、`npm test`、`npm run pack:skill`。验收与实际宿主覆盖见 [verification.md](upload-work-schedule/references/verification.md)。

