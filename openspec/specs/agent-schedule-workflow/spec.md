# agent-schedule-workflow Specification

## Purpose
TBD - created by archiving change add-local-schedule-upload-skill. Update Purpose after archive.
## Requirements
### Requirement: Independently distributable generic Skill

系统 SHALL 提供面向 Codex、Cline、DeepSeek Harness 等电脑端通用 Agent、符合通用 Agent Skills 结构的 `upload-work-schedule` 包，包含 `SKILL.md`、本地可执行入口、运行依赖声明和参考资料。包 MUST 能在没有 Sirloin 服务、MySQL、Redis、.NET 项目或相邻 `sirloin-ui` 源码的员工电脑上运行；发布包不得要求员工编译 TypeScript。手机 App、手机执行及云电脑适配不属于本次支持范围。

Skill 实现与资源 MUST 生成到当前 `sirloin` 项目的同级 `sirloin-skills/upload-work-schedule/`，正式发布目录或压缩包 SHALL 输出到 `sirloin-skills/dist/`。实施 MUST 保留目标项目的已有 Git、OpenSpec 与其他配置，不在当前项目的 `skills/` 中生成实现，也不得让发布物依赖两个参考项目的路径或符号链接。

#### Scenario: Generate the Skill in the specified sibling project

- **WHEN** 实施并打包 `upload-work-schedule`
- **THEN** `SKILL.md`、脚本、源码、测试和资源位于同级 `sirloin-skills/upload-work-schedule/`，正式发布物位于该项目 `dist/` 下，现有项目配置得到保留

#### Scenario: Run the package outside the repository

- **WHEN** 将发布包复制到仓库外，在满足所声明运行依赖的本机执行工作簿分析命令
- **THEN** 命令成功运行，不请求 Sirloin API，也不读取开发机器或相邻仓库的文件

#### Scenario: Agent lacks execution capabilities

- **WHEN** 宿主 Agent 缺少本地文件读取、脚本执行或所需网络访问能力
- **THEN** Skill 明确说明缺失能力与运行前提，不宣称已经分析文件或上传数据

### Requirement: Desktop Agent setup shares one local execution core

交付 SHALL 提供 Codex、Cline 和 DeepSeek Harness 各自的 Skill 加载、调用及文件 / 终端 / 网络能力配置指引，以实施时的官方文档为依据。三种宿主 MUST 使用同一业务脚本、结构化命令协议、计划格式和本地数据目录规则，不要求专有 Agent 插件或远程工具服务。实际验证版本、操作系统及未覆盖组合 SHALL 明确记录。

#### Scenario: Use the package from a configured desktop Agent

- **WHEN** 电脑端 Agent 按其接入指引加载 Skill，并获得所需本地能力
- **THEN** 能调用包内预编译 Node.js 入口分析文件和运行模拟上传，中文 / 空格路径及工作目录变化不会改变数据读取或计划语义

#### Scenario: Reuse employee data across desktop Agents

- **WHEN** 员工在同一电脑上的 Codex、Cline 和 DeepSeek Harness 之间切换，并指定同一员工数据目录
- **THEN** 已确认映射、布局及运行记录按相同版本化格式复用，不要求重新配置业务映射或复制至某个宿主的专有目录

### Requirement: Structured Agent and script interaction

脚本 SHALL 使用版本化 JSON 返回状态、结果和诊断，并将运行日志与结果分离。Skill MUST 使用脚本产生的完整数据，不要求模型逐格转写排班；解析结果 SHALL 提供工作表、布局、符号和异常摘要以支持交互。

#### Scenario: Analyze a workbook and resolve ambiguity

- **WHEN** 脚本发现多个候选工作表、月份、人员匹配或未定义班次符号
- **THEN** 返回结构化待解决项及原单元格位置，Agent 聚合询问用户，仅将已明确的信息传回脚本

#### Scenario: Normal analysis requires configuration discovery

- **WHEN** 分析过程中需要门店、人员或系统班次信息
- **THEN** Agent 可以自动调用配置发现工具，前置缓存步骤不产生逐步确认请求

### Requirement: Preview and confirm the exact upload plan

Skill MUST 在正式 commit 前展示账号、品牌、门店、月份、参与和未参与员工、班次 / 加班 / 休假映射及待解决项，并获得用户对该具体计划的确认。确认 SHALL 绑定计划摘要；发现问题的计划不得正式提交。

#### Scenario: Confirm a complete plan

- **WHEN** 计划完整且用户确认其展示的上传范围与映射
- **THEN** 提交工具接收同一版本计划及摘要，不扩大员工、门店、月份或数据范围

#### Scenario: Plan changes after confirmation

- **WHEN** 文件内容、人员范围、月份或映射在确认后发生变化
- **THEN** 原确认失效，Skill 展示更新计划并重新取得确认后才能 commit

### Requirement: Reuse local profiles without hiding changes

系统 SHALL 在独立于 Skill 安装目录的本地数据目录中按员工号、品牌、门店和格式版本保存已确认映射与布局。复用 MUST 核对当前系统人员和班次，只为新增或失效的绑定询问用户。

#### Scenario: Reuse an unchanged mapping next month

- **WHEN** 下个月的工作簿使用相同含义的班次符号，且最新系统绑定仍有效
- **THEN** 自动复用已确认映射，展示复用结果，不要求用户重新解释每个符号

#### Scenario: A referenced system shift changes

- **WHEN** 已保存映射对应的班次 ID 消失，或相关名称 / 时间发生变化
- **THEN** 将受影响映射标记为待确认，阻止携带失效绑定的计划提交，不虚构替代 ID

#### Scenario: A retained but previously unused mapping changes

- **WHEN** 已保存符号本月未使用，但其系统班次的名称或时间在复用前变化
- **THEN** 仍核对该映射并将失效绑定剔除，不因旧 profile 只索引实际使用班次而漏检，也不将旧映射重新绑定到变化后的目录

### Requirement: Preserve employee-local data and explain execution boundaries

Skill 更新 MUST 不覆盖员工 profiles、计划和回执。运行记录 MUST 不输出 Cookie 或完整认证凭据；说明 SHALL 区分本地脚本执行与模型推理位置，不宣称使用云模型时 Excel 数据必然完全留在本机。

#### Scenario: Upgrade the Skill package

- **WHEN** 员工替换 Skill 程序和参考资料
- **THEN** 独立数据目录中的既有映射与运行记录保留，可识别其格式版本

#### Scenario: Produce an analysis summary

- **WHEN** 脚本向 Agent 返回分析所需数据
- **THEN** 默认返回结构、必要样例、映射及异常摘要，完整逐日矩阵由脚本读取和处理，日志不包含会话 Cookie

