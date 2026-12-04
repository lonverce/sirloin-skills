# 会话交接

同步日期：2026-12-05（Asia/Shanghai）。用户准备在本项目目录开启新 Agent 会话，后续工作以用户的新请求为准；本次仅同步提案与上下文。

## 当前提案和目录

OpenSpec 变更：[add-local-schedule-upload-skill](../openspec/changes/add-local-schedule-upload-skill/proposal.md)。已原样同步 `.openspec.yaml`、proposal、design、tasks 和三项 capability spec；29/29 实施任务完成，尚未归档。`sirloin` 中原件保留，本项目副本作为后续会话入口；同步后不自动双向更新。

原提案在 `sirloin` 项目中编写，保留了当时的路径和“仅提案、尚未实施”等阶段性描述。阅读这些历史内容时，应结合已完成 tasks、本交接说明及实际验收记录判断当前状态，不能据此重做已完成实现。

| 内容 | 相对本项目根目录的位置 |
|---|---|
| 提案、设计、规格、任务 | `openspec/changes/add-local-schedule-upload-skill/` |
| Skill 指令 | `upload-work-schedule/SKILL.md` |
| 独立 TypeScript 执行核心 | `upload-work-schedule/src/` |
| 预编译入口和构建/演示脚本 | `upload-work-schedule/scripts/` |
| 模拟接口、Excel、隔离发布测试 | `upload-work-schedule/tests/` |
| 命令、协议、宿主接入和验收资料 | `upload-work-schedule/references/` |
| 可分发目录和 zip | `dist/` |
| 原 Sirloin .NET 后端（参考） | `../sirloin/` |
| 原 Vue 前端（参考） | `../sirloin-ui/` |

提案中 `src/Sirloin.Application/...` 等后端路径应从 `../sirloin/` 读取；其中 `../sirloin-skills/upload-work-schedule/` 即本项目的 `upload-work-schedule/`。原 .NET 10 升级规格属于 `sirloin`，不迁入此项目。两个相邻项目只用于开发时理解业务，Skill 运行不依赖它们。

## 用户目标与确认的业务规则

员工把已填写的排班 Excel 交给本地电脑 Agent，由 Agent 识别布局、集中澄清映射，调用确定性脚本逐格处理并直接访问排班系统，减少 Sirloin 服务中转和托管成本。

- 目标宿主为电脑端 Codex、Cline、DeepSeek Harness；暂不考虑手机 App、手机执行、云电脑和专有插件。用户特别要求代码质量、可读性和必要注释。
- `step1`–`step6`、`AddStep1`、`AddStep2` 只更新临时缓存。分析阶段允许自动、重复调用配置发现，不要求逐步确认。
- 只有 `step7_CommitWorkShift` 正式写入，包括普通 `sType=1` 和补录 `sType=2`。正式提交前必须展示具体来源、账号/品牌/门店/月、参与范围、映射和完整计划摘要，获得对应计划确认。
- `NotInWorkList` 是门店全员减去本次参与员工，不是失败人员或整月休息。Excel 中无法匹配的员工不得静默丢弃。
- 首版支持 `.xlsx`，单次一个门店/月份。Agent 处理歧义，脚本读取全部选定区域并校验，不要求模型逐格转写。
- 月份窗口为上海时区“次日所在月及其后一个月”，不照搬旧前端 23 日切换逻辑。未知符号、空白和加班方向不能猜测；加班支持 0.5–7.5 小时、0.5 步长。
- 员工数据默认保存在 `~/.sirloin-schedule`，支持覆盖，共用同目录可跨宿主复用。程序更新保留 profile、计划和回执，Cookie 仅保存在会话内存。
- 超时、未完成提交意图、部分成功不得自动重放；`SaveCount` 是上游提交次数信息，不是成功员工数。
- 用户无需部署，也没有要求下线旧 ECS / RDS / Tair 或改造旧服务；本 Skill 不依赖数据库、Redis、Docker 或 .NET。

## 已完成内容及验证边界

已实现结构化 JSON CLI、灵活布局提取、身份/班次映射、不可直接改写的摘要计划、独立 HTTP/Cookie 会话、普通/补录流程、本机跨进程作用域锁、持久化意图与回执、去重和逐人逐日核对，包含预编译分发包与三类宿主接入说明。

最近一次验证：52 项自动化测试通过，类型和格式检查、Skill 结构校验、OpenSpec strict 校验通过；当时完整 npm audit 为 0 个已知漏洞。运行环境 macOS arm64、Node 22.22.3、npm 10.9.8。独立 Codex Agent 已完成“加载 Skill→澄清映射→具体预览确认→本机模拟提交”的前向试用；Cline/DSH、Windows/Linux 未实机验证。详细依据见 [验收记录](../upload-work-schedule/references/verification.md)。这些是历史结果，后续代码改动后运行适当检查，不把它们当作新改动的测试结果。

用户已授权提供的员工账号进行真实登录与门店配置读取；2026-12、2027-01 的普通 step1–step6 均成功，每月返回完整名册 7 人、班次 10 个。没有执行真实 step7，真实新员工分支、正式回执和特殊配置非空场景未验证。

已根据 API 实际返回修正/补充：

- 促销日项使用 `day,month,selectOn,selected`，没有旧 DTO 假定的 `year`；兼容 year 缺省，也兼容旧含 year 形态。
- `WaiCuShopInfo` 在已有配置月份返回 `"[]"`，未配置月份返回 `""`，两者均识别为空。
- 区分 step5 的 `RestDays` 与 `FreeDays` 大小写和用途。
- 识别 `WaiCuWFName` 指定的外促班次，以及 `arrLeaves`、`arrLeaveWFName`、`objAuditStatus` 等扩展状态。非空未知特殊配置、缺少目标门店的外促计划先诊断阻止，不伪造支持。
- 用户最新明确要求：接口兼容性继续依据 API 返回字段分析，暂不从页面验证。

仍有限制：新员工发现只能见补录名册，需要此前完整普通快照作为 `rosterBaseline`；首版支持一个补录批次再回普通流程；已选促销日沿用旧后端限制停止；未知结果无可靠远端读取端点，只能人工核对。不能宣称模拟验收等同真实正式上传通过。

真实账号标识、原始回包、员工姓名和排班矩阵未写入仓库或发布物。此前真实读取输入/证据位于本机 `/tmp/sirloin-live-read-test/`，独立前向试用位于 `/tmp/sirloin-skill-agent-tryout 演示/forward-test/`；临时目录可能被系统清理，不能作为程序依赖，也不应将其中真实数据拷入发布包。临时演示服务已结束。

## 暂不处理：旧 Sirloin 单员工整月遗漏

用户反馈某姓江员工最近两三个月整月未上传，但旧 Sirloin UI 不报错。用户随后明确“先不处理这个问题”，此项仅留档，不是后续会话自动继续的任务。未修改旧前后端代码，未进行真实正式提交，尚未确认这次具体根因。

已确认和复现的事实：

- 当前 12 月名册及 step4–step6 前置数据包含该员工，`notInWork=false`，前置调用业务码为 0。临时准备数据不能证明正式结果已保存。
- 旧前端 `../sirloin-ui/src/utils/LorealWorkingSchedule.ts` 遇到空白姓名行或“休息”行就 break；后面的员工被静默忽略。使用合成 `.xlsx`、前端锁定的 read-excel-file 6.0.1 及原解析器复现：连续行包含两人，在第二人前插空行或“休息”行则只提交一人，无异常。没有取得用户原始失败 Excel，因此不能断言该员工实际被这条逻辑漏读。
- 旧后端 `CommitStepState.BuildWorkShift` 只遍历上游返回人员，没有核对请求人员是否缺失；普通提交只检查整体业务成功，不核对 `BAList/BAData` 后才向 UI 返回 StoreName/SaveCount。这解释了部分遗漏可能未被提示，但不证明本次哪一步遗漏。
- 历史 10/11 月 step2 返回全店空名册，无法通过这些调用核实历史员工上传结果；不能据此推断只有该员工不在店。
- 若用户重启此问题，关键缺失证据是最近一次失败的原始 Excel、当次 `personalSchedules` 是否含该员工，以及 step5/6/7 对应的人员集合和逐日回执。不要通过真实补传来诊断，仍遵循具体计划确认。

本机复现脚本、合成 Excel 和只读诊断输出在 `/tmp/sirloin-jiang-diagnosis/`，包含真实数据的输出继续留在仓库外。

## 新会话常用命令

在项目根目录检查提案：

```sh
openspec status --change add-local-schedule-upload-skill
openspec validate add-local-schedule-upload-skill --strict
```

维护执行核心：

```sh
cd upload-work-schedule
npm ci --ignore-scripts
npm run format:check
npm run build
npm test
npm audit
npm run pack:skill
```

员工安装只需生产依赖和预编译脚本，不需要 TypeScript。协议、命令参数和恢复语义分别以 `references/protocol.md`、`references/commands.md` 和 `references/verification.md` 为入口。
