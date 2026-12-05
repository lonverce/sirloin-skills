# direct-schedule-upload Specification

## Purpose
TBD - created by archiving change add-local-schedule-upload-skill. Update Purpose after archive.
## Requirements
### Requirement: Direct upstream session and protocol handling

本地客户端 SHALL 直接访问现有排班系统，保持每次运行的 HTTP / Cookie 会话，正确序列化请求并解码外层 `d`、嵌套 JSON 及业务错误码。客户端 MUST 不依赖 Sirloin 登录或服务中转，不将 HTTP 200 单独作为业务成功依据。

#### Scenario: Decode a successful nested response

- **WHEN** 上游返回 `d` 内的 JSON 字符串，且业务 `Data` 为再次编码的字符串或 JSON
- **THEN** 客户端按对应协议得到结构化数据，保留真实系统标识及业务状态

#### Scenario: Authentication or business protocol fails

- **WHEN** 上游返回登录页、异常重定向、未知结构或非零 `err`
- **THEN** 返回明确的认证 / 协议 / 业务错误，不生成成功结果，也不通过猜测格式继续正式提交

### Requirement: Automatic configuration discovery only changes temporary caches

配置发现 SHALL 封装现有普通和新员工前置接口，包括必要的员工选择、促销日、休假与调休缓存步骤，返回门店、名册、班次及日历快照。Agent MUST 能在分析阶段自动、重复调用该工具，无需为前置缓存步骤逐次确认。配置发现 MUST 从不调用 `step7_CommitWorkShift`，任何 `sType` 均不得通过发现工具提交。

#### Scenario: Discover a normal store configuration

- **WHEN** Agent 为分析 Excel 调用配置发现
- **THEN** 客户端完成必要前置流程并返回结构化快照，不要求逐步确认，捕获的请求中没有最终 commit 端点

#### Scenario: Discovery encounters new employees

- **WHEN** 门店前置响应要求进入新员工流程
- **THEN** 发现工具可调用 `AddStep1` 和 `AddStep2` 获取配置，但不调用 `sType=2` 或任何其他 step7 提交

#### Scenario: Every roster employee was previously excluded

- **WHEN** 普通配置发现返回非空名册且全员 notInWork 为 true
- **THEN** 可以临时选择全员取得目录，不调用 step7；正式提交必须按确认计划重建范围，不能继承发现阶段的全员选择

### Requirement: Rebuild preparation from the confirmed plan

正式执行 MUST 使用已校验且已确认的计划，在独立运行会话中重建账号、门店、月份、参与人员、休假、调休和班次临时状态，不依赖分析阶段缓存仍然有效。执行器 SHALL 在本机将同账号 / 门店 / 月份的发现和上传任务串行化。

#### Scenario: Analysis cache expires before upload

- **WHEN** 员工确认计划后，先前配置发现所产生的缓存已过期或被其他分析替换
- **THEN** 执行器重新准备完整临时状态，再按确认计划提交，不直接复用旧缓存执行最终请求

#### Scenario: Concurrent local tasks share the same scope

- **WHEN** 同一台电脑对相同账号、门店和月份同时发起配置发现及正式上传
- **THEN** 执行器避免两个流程交错修改临时状态；不同电脑之间不宣称具有全局互斥能力

### Requirement: Execute normal and additional-employee branches completely

上传执行器 SHALL 承接现有普通与新员工流程。普通最终提交使用 `sType=1`；新员工流程使用其确认的排班和休假数据完成补录及 `sType=2`，再返回门店流程完成普通提交。所有 step7 调用 MUST 属于用户确认的同一计划范围，并分别记录结果。

#### Scenario: Complete a normal upload

- **WHEN** 前置响应不要求新员工补录，且计划通过验证和确认
- **THEN** 完成员工参与范围、休假、调休与班次准备，使用 `sType=1` 提交计划中的数据

#### Scenario: Complete the new-employee path

- **WHEN** 上游要求补录且计划包含对应人员完整数据
- **THEN** 使用相应数据执行新增分支、记录 `sType=2` 结果，再完成后续普通流程，不遗漏或重复生成员工排班

#### Scenario: Required additional-employee data is absent

- **WHEN** 上游要求补录某人员，而计划未包含该人员的完整数据
- **THEN** 返回待解决问题，不自动扩大参与范围、不生成空排班，也不执行该分支的正式 commit

### Requirement: Record commits and avoid blind retries

执行器 MUST 在每次正式请求前保存请求意图和计划摘要，收到结果后保存对应回执。超时、断线、未完成请求意图或后续分支失败 SHALL 区分为结果未知或部分成功，不能自动重放整条流程。本机已有成功回执的相同计划默认展示原结果。

#### Scenario: Final commit times out

- **WHEN** 最终请求已经发出但未收到能够判断结果的响应
- **THEN** 记录 `result-unknown`，保存已知步骤，不宣称未提交或自动重试；有可靠核对能力时核对，否则提示用户检查结果

#### Scenario: New-employee commit succeeds before a later failure

- **WHEN** `sType=2` 已成功，而普通流程随后失败
- **THEN** 报告部分成功及具体已写入范围，保存两阶段进度，不从头重复提交已成功的新员工数据

#### Scenario: Repeat an already completed local plan

- **WHEN** 请求执行具有成功本地回执的同一计划摘要
- **THEN** 默认返回该回执及已有状态，不再次调用最终提交端点

#### Scenario: Explicitly retry a preparation-only failure

- **WHEN** 用户明确要求再次执行已确认计划，且前次为 failed 或 blocked、没有任何正式提交意图
- **THEN** retryPreparation 入口重新校验同一计划、重建前置状态并保留旧失败信息；默认调用仍复用旧记录，任何已有正式意图（包括业务拒绝）、部分成功或未知结果均不得重放

### Requirement: Verify acknowledged results and report coverage honestly

客户端 SHALL 核对业务成功响应及其提供的员工、日期、班次和工时信息，与计划比较并保存差异。缺失的核对字段 MUST 明确标为未核实；`SaveCount` 不得被解释为成功员工数或日条目数量。

#### Scenario: Upstream returns matching per-day data

- **WHEN** 业务响应成功且提供的 `BAList` / `BAData` 与计划一致
- **THEN** 返回成功回执及实际核对覆盖范围，保留上游提交次数信息

#### Scenario: Returned data differs or omits verification fields

- **WHEN** 响应有不一致项或不足以核对全部计划字段
- **THEN** 明确区分已确认提交、核对失败和未核实字段，不声称全量一致，不因核对不足自动重复 commit

### Requirement: Validate locally without unintended real submissions

验收 SHALL 使用合成 Excel 和模拟上游覆盖普通、新员工、协议错误、并发及恢复路径，并验证发布包独立运行。真实上游联调结果 MUST 单独记录；未执行的真实提交不得标记通过，也不得为了测试自动提交员工真实排班。

#### Scenario: Run automated acceptance tests

- **WHEN** 执行客户端和 Skill 包验收测试
- **THEN** 测试只访问明确的本地模拟服务，验证发现阶段零 step7 及提交阶段精确请求范围，不依赖生产凭据

#### Scenario: Live integration is not available

- **WHEN** 本地验收完成，但没有明确测试账号或具体测试计划的提交确认
- **THEN** 交付本地验收证据并说明真实系统未验证，不执行真实 commit；该限制不阻止将本地实现验收标记完成

