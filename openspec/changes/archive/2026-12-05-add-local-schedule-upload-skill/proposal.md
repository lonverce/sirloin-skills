## Why

员工上传排班目前依赖 `sirloin-ui` 解析 Excel，再由 Sirloin 后端调用排班系统，因而需要持续维护服务器、数据库和缓存。核心流程可以在员工电脑执行，通过面向 Codex、Cline、DeepSeek Harness 等电脑端通用 Agent 的 Skill 完成表格分析、班次映射问答与直接上传，降低托管成本并适应不同表格布局。

## What Changes

- 在本项目同级的 `../sirloin-skills/` 中生成可独立分发的电脑端通用 Skill 包，具体目录为 `../sirloin-skills/upload-work-schedule/`，包含 `SKILL.md`、本地执行脚本、接口与业务参考资料；以 Codex、Cline、DeepSeek Harness 为代表提供安装和调用指引，使用同一执行核心与数据契约。使用者的 Agent 需要具备员工电脑上的文件读取、终端脚本执行和 HTTPS 访问能力。
- 将现有前端的 Excel 校验和班次转换规则、后端的上游接口协议与上传状态机迁移为独立客户端。新链路不依赖 Sirloin API、JWT、MySQL、Redis 或 ASP.NET 服务。
- Agent 识别工作表、表头、月份和人员区域，询问无法确定的员工对应关系、班次与加班含义；脚本完整读取单元格并构建可校验、可追溯的上传计划。
- 将全部前置接口流程封装为配置发现工具，允许 Agent 在分析阶段自动、重复调用。**已确认：前置调用仅更新上游临时缓存；只有 `step7_CommitWorkShift` 写入正式排班。** 配置发现不得调用该最终端点。
- 按本次参与人员生成 `InWorkList`，按门店全员减去参与人员生成 `NotInWorkList`。未参与人员不生成本次排班数据；表格人员无法匹配时阻止提交，不能静默忽略。
- 确认映射和上传范围后，执行器按已确认计划重建前置状态，处理普通上传和新员工补录分支，再完成最终提交；保存执行进度和回执，核对逐员工、逐日结果。
- 将门店映射、表格布局和运行记录保存到员工本地数据目录，支持复用、过期检查和异常恢复。

## Capabilities

### New Capabilities

- `agent-schedule-workflow`: 电脑端通用 Skill 的独立交付、Codex / Cline / DeepSeek Harness 接入说明、Agent 与脚本分工、员工交互、本地配置复用及最终上传确认。
- `schedule-plan-validation`: Excel 结构提取、人员与班次映射、逐日计划、参与范围、完整性校验及来源追溯。
- `direct-schedule-upload`: 直接访问上游、配置发现与正式提交边界、完整上传状态机、结果核对及不确定结果处理。

### Modified Capabilities

无。既有 `dotnet-10-platform` 规格及当前 Web 服务能力保持不变；新增本地 Skill 链路与原系统并存。

## Impact

- 独立 Skill 源码、构建 / 打包配置、模拟接口测试、样例表格及使用说明放在已有同级项目 `../sirloin-skills/upload-work-schedule/`，发布目录或压缩包输出到 `../sirloin-skills/dist/`。本仓库保留当前 OpenSpec 提案及业务参考，不在 `sirloin/skills/` 中生成 Skill 实现。
- 实施时遵循 `sirloin-skills` 已有项目约定，保留其 Git、OpenSpec 和现有文件；包运行时不引用 `sirloin-ui` 源码、当前 .NET 项目或跨目录符号链接。
- 复用依据为前端 `src/utils/LorealWorkingSchedule.ts` 和后端 `LorealClient`、`WorkSchedules/Steps` 中的规则；不修改相邻前端仓库，不删除现有后端或调整数据库结构。
- 首版支持 `.xlsx`、每次一个门店和月份、完整的普通与新员工流程。手机端安装 / 执行、云电脑或手机遥控适配、旧 `.xls`、图片识别、自动排班生成、跨门店批量提交、专有 Agent 插件及集中账户系统不在本次范围。
- 员工本地执行替代服务器中转；模型调用及员工终端依赖仍有成本。本次提案不调用排班系统、不提交真实排班；实施时的真实 commit 仅在用户指定并确认具体测试计划后执行。
