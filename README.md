# sirloin-skills

面向电脑端 Agent 的门店排班上传 Skill。员工提供已填写的 Excel，Agent 识别布局、澄清人员和班次映射，本地脚本逐格读取并校验，在员工确认具体计划后直接上传到排班系统。

## 功能与适用范围

- 支持 `.xlsx`、不同工作表布局、员工匹配、班次、休息及明确方向的早晚加班；每次处理一个门店、一个月份。
- 脚本完整读取选定区域，校验日期、漏填、重名和未知符号，保留原单元格位置供核查。
- 展示参与及未参与人员、班次映射和计划摘要，确认后执行普通上传或符合条件的新员工补录。
- 在本机保存已确认映射、布局、计划和回执，便于后续月份复用及异常核对。

本地执行核心独立运行，无需部署 Sirloin 服务、数据库、Redis、Docker 或 .NET。首版不支持旧 `.xls`、图片识别、公式计算、自动生成排班或跨门店批量上传。

## 安装

电脑上需要 Node.js 22.12+，以及具备本地文件读取、终端执行和 HTTPS 访问能力的 Agent。提供 Codex、Cline、DeepSeek Harness 的接入指引；各宿主自身的 Node.js 要求也需满足。具体版本和权限配置见 [安装与宿主接入](upload-work-schedule/references/hosts.md)。

### 使用发布包

取得发布的 zip，解压后保留完整的 `upload-work-schedule/` 文件夹，放入宿主的 Skill 目录。例如项目级安装位置：

配置 OSS 下载域名后，`https://<下载域名>/skills/upload-work-schedule/@latest` 可直接下载最新正式版本；固定版本位于 `skills/upload-work-schedule/v<版本号>/`。`@latest.json` 提供具体版本、文件路径与 SHA-256。下载入口和发布配置见 [版本发布说明](docs/releasing.md)。

| 宿主 | Skill 路径（相对于项目根目录） |
|---|---|
| Codex | `.agents/skills/upload-work-schedule/` |
| Cline | `.cline/skills/upload-work-schedule/` |
| DeepSeek Harness | `.dsh/skills/upload-work-schedule/` |

在解压后的 `upload-work-schedule/` 目录运行：

```sh
npm ci --omit=dev --ignore-scripts
node scripts/cli.mjs doctor
```

发布包已包含预编译 JavaScript，员工无需安装 TypeScript 或执行构建。`doctor` 显示运行环境、数据目录和允许上传的月份，不会登录或提交排班。

### 从源码运行

克隆仓库后，在仓库根目录执行：

```sh
cd upload-work-schedule
npm ci --ignore-scripts
npm run build
node scripts/cli.mjs doctor
```

源码仓库忽略生成的执行入口，需要先构建再使用、测试或打包。

## 使用

在 Agent 中加载 [upload-work-schedule](upload-work-schedule/SKILL.md)，提供排班文件的绝对路径、员工账号、门店及月份。Codex 请求示例：

```text
$upload-work-schedule 帮我分析“/本地路径/本月 排班.xlsx”，先确认人员和班次映射并展示完整预览，等我确认后再上传。
```

Cline 和 DeepSeek Harness 可使用 `/upload-work-schedule`，具体加载方式见宿主接入文档。使用过程如下：

1. Agent 分析工作表、日期列和员工区域，调用配置发现获取门店名册及班次。
2. 集中确认重名、未知符号、休息含义和加班方向；空白不自动视为休息，`A+2` 需明确早加班或晚加班。
3. 脚本构建并校验完整计划，展示来源文件、账号、品牌、门店、月份、参与范围、映射和完整摘要。
4. 员工确认该具体计划后才正式上传；文件、人员范围或映射变化时需要重新预览和确认。
5. Agent 解释正式提交状态、回执差异及未核实字段。超时、结果未知或部分成功时先人工核对，不自动重复提交。

允许上传月份为上海时区“次日所在月及其后一个月”，以 `doctor` 输出为准。新员工发现若只能获得补录名册，需提供此前同账号、品牌、门店的完整快照作为基准；缺少基准时停止，不补造人员范围。

### 先用模拟数据试用

在已安装依赖、具有预编译入口的 Skill 目录执行，将示例路径替换为实际绝对路径：

```sh
node scripts/start-demo.mjs --directory "/绝对路径/排班演示"
```

保持终端运行，将输出中的 Excel 和 `demo-context.json` 路径交给 Agent，并明确“仅使用 context 中的 mockUrl 模拟上传”。演示使用合成人员和本机接口，结束后按 Ctrl+C。完整步骤见 [验收记录](upload-work-schedule/references/verification.md)。

## 本地数据与恢复

映射、计划和回执默认保存在 `~/.sirloin-schedule/`，可通过 `--data-dir` 或环境变量 `SIRLOIN_SCHEDULE_DATA_DIR` 覆盖。同一电脑上的多个宿主可共用同一数据目录；更新 Skill 时保留该目录，替换程序后重新安装依赖。

配置发现只更新上游临时缓存；只有 `step7_CommitWorkShift` 正式写入。正式提交必须绑定员工确认的计划摘要。发生异常后使用 `show-run` 查看本地记录；仅在没有任何正式提交意图的前置失败中，才支持员工明确要求后的显式重试。命令参数、状态和恢复边界见 [命令契约](upload-work-schedule/references/commands.md)。

Cookie 仅保存在会话内存。脚本在本机运行；使用云模型时，发给 Agent 的姓名、样例、映射和诊断仍可能交给云模型。本地数据含员工信息，应与日常工作文件一样妥善保管。

## 开发与打包

在仓库根目录执行：

```sh
node --test .github/scripts/*.test.mjs
cd upload-work-schedule
npm ci --ignore-scripts
npm run format:check
npm run build
npm test
npm run pack:skill
```

产物生成在根目录的 `dist/upload-work-schedule/`、`dist/upload-work-schedule-<版本号>.zip` 和 `dist/SHA256SUMS`。版本号统一从 `package.json` 读取；`dist/`、`node_modules/` 和生成的执行入口不提交到 Git。

仓库提供 [GitHub Actions 工作流](.github/workflows/ci-release.yml)：普通 PR 和 `main` 更新执行 CI；Release Please 自动维护发布 PR，合并发布 PR 后创建版本 Tag 和 GitHub Release，随后从该 Tag 构建并上传 OSS。版本号、锁文件和 CHANGELOG 由工具更新。具体配置及失败补发见 [版本发布说明](docs/releasing.md)。

## 参考资料

| 内容 | 文档 |
|---|---|
| Agent 操作流程 | [SKILL.md](upload-work-schedule/SKILL.md) |
| 安装、宿主权限及用户级目录 | [hosts.md](upload-work-schedule/references/hosts.md) |
| JSON 输入、退出码及异常恢复 | [commands.md](upload-work-schedule/references/commands.md) |
| 接口与业务规则 | [protocol.md](upload-work-schedule/references/protocol.md) |
| 测试结果及实机覆盖 | [verification.md](upload-work-schedule/references/verification.md) |
| 自动版本、OSS 路径与最新版本入口 | [releasing.md](docs/releasing.md) |
| 当前能力规格 | [openspec/specs](openspec/specs/) |
| 已归档提案与实施任务 | [add-local-schedule-upload-skill](openspec/changes/archive/2026-12-05-add-local-schedule-upload-skill/proposal.md) |

最近记录的 Skill 自动化验收为 63 项通过，发布工具另有 8 项模拟测试。Codex 已完成模拟流程试用；Cline/DSH、Windows/Linux 未实机验证。真实接口验证覆盖登录和普通配置发现，未执行真实正式提交；详细依据和新员工、特殊配置等限制见验收记录。

