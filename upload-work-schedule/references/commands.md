# 命令契约 v1

入口：`node "<skill>/scripts/cli.mjs" <command> --input "<input.json>" [--data-dir "<目录>"]`。
所有路径使用绝对路径；相对路径按进程当前工作目录解释，不按 JSON 文件目录解释。参数通过 JSON 文件传递，避免 shell 引号、中文和插值问题。stdout 只有一行 JSON，诊断不混入结果；安装器的 npm 输出属于安装日志。

响应统一 `{ "schemaVersion": 1, "status": "...", "result": {...} }` 或 `error:{code,message,details?}`。

| 状态 | 退出码 | 下一步 |
|---|---:|---|
| ready / succeeded | 0 | 查看结果；succeeded 表示上游业务确认，仍需查看核对覆盖 |
| needs-input | 2 | 聚合问题，补充布局、月份、人员或符号映射 |
| blocked | 3 | 解决错误，不能正式提交 |
| submitting | 4 | 运行中状态，不另起同范围任务 |
| failed | 5 | 查看错误和记录，不自动重放 |
| partial-success | 6 | 已有正式写入，人工核对后处理 |
| result-unknown | 7 | 请求可能已写入，人工核对，禁止自动重试 |

`doctor`、`--help` 不需要 `--input`。`doctor` 检查本地运行能力，返回允许月份和数据目录，不测试网络/账号有效性。

## 分析与配置

`inspect-workbook`: `{"file":"/绝对路径/排班 表.xlsx"}`，返回工作表维度、合并范围、前 8 行/10 列样例及原值/类型。不是全表转写。

`inspect-region`: `{"file":"...","sheet":"月排班","startRow":10,"endRow":15,"columns":[1,2,3,4]}`，最多 50 行/40 列，补充结构识别。

`list-stores`: `{"account":"员工号文本"}`，返回系统门店 `storeNo`、`brandNo`、`name`。此命令不代表已准备好上传。

`discover-store`:

```json
{
  "target": {"account":"员工号文本","brand":"品牌原始ID","store":"门店原始ID","year":2026,"month":12}
}
```

年/月仅示例，以 `doctor.allowedMonths` 和实际 Excel 年月为准。输出 `snapshotFile` 及名册、班次、分支、日历等。发现可自动重复，不包含任何 step7。普通名册全员 `notInWork:true` 时，发现阶段临时选择全员以获取目录；正式执行仍按用户确认计划重建参与范围。空名册返回 `ROSTER_EMPTY`。

新员工分支仅能见到待补录人员，返回 `rosterComplete:false` 和 `FULL_ROSTER_REQUIRED`。可通过 `rosterBaseline:"/同门店此前完整普通快照.json"` 合并旧名册与补录人员；提交时普通分支必须重新核对全店名册，变化则停止。不提供人工编造 ID 的绕过选项。首次使用且没有完整基准时，需先取得系统完整名册快照，不能直接提交。

发现还识别当前接口的 `WaiCuWFName`（外促班次名）、`WaiCuShopInfo`、请假及审核扩展状态。空值按当前已验证格式处理；非空的未支持配置以 `preparationIssues` 返回并阻止计划提交。被系统指定为外促的班次需要目标门店信息，首版不会用空数组伪造该信息。

模拟时在 `list-stores` / `discover-store` / `commit-plan` 输入增加 `"mockUrl":"http://127.0.0.1:端口"`，只允许数字回环 IP 和明确端口，不允许公共主机。计划绑定配置发现的端点，模拟计划无法转投生产。可选 `timeoutMs` 范围 20–120000，默认 30000 毫秒。

## 构建计划

`build-plan` 最小完整输入如下。行列从 **1** 开始，数组逐个列出完整范围，日期列可不连续；不要省略表格里尚未匹配的员工。示例日期数组需由脚本按实际月份生成，不能仅给片段。

```json
{
  "file": "/绝对路径/排班 表.xlsx",
  "snapshot": "/员工数据/snapshots/编号.json",
  "layout": {
    "sheet": "月排班", "dateRow": 2, "weekdayRow": 3,
    "nameColumn": 1, "idColumn": 2,
    "dateColumns": [3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33],
    "employeeRows": [4,5]
  },
  "mapping": {
    "A": {"kind":"shift","shiftId":"系统真实班次ID"},
    "OFF": {"kind":"rest","label":"休息"},
    "A早2": {"kind":"shift","shiftId":"系统真实班次ID","preOt":2,"postOt":0}
  },
  "overtimeRules": [{"baseSymbol":"A","direction":"post"}],
  "employeeBindings": {"A4":"已确认的真实员工ID"}
}
```

`weekdayRow`、`idColumn` 可省略；星期支持中文周/星期/礼拜、英文短/全称和 0–6（周日为 0）。日期支持日数字、带“日/号”的日数字、Excel 日期和明确同年同月的 ISO 日期。日期列必须恰好覆盖自然月，不支持重复/缺失日期。排班区合并、空白、错误值、无缓存公式均阻止提交；合并标题可正常用于识别。

人员优先按文本工号精确匹配，否则按唯一姓名。数字工号阻止构建，避免丢前导零。`employeeBindings` 只在用户明确消除重名或别名歧义后传入，以姓名单元格坐标为键；不能覆盖表内冲突的工号。

休息仅通过明确 `kind:rest` 表达，`label` 保存员工确认的业务含义；上游统一序列化为休假日，本工具不提供未被现有接口表达的假别代码。特殊假别是否可按休息处理必须问清。班前/班后加班可同时提供，分别 0 或 0.5–7.5、0.5 步长。`A+2` 只有在明确方向规则后才展开；精确符号映射优先。

`reuseProfile:true` 自动补充已确认的布局、映射和加班规则。全部保留映射引用的班次都会检查（包括上次表格未使用的符号和旧版 profile）；失效班次绑定从复用映射中剔除并报告；新增符号仍为待解决项；人员别名按源工号/唯一源姓名复用，不按上个月行号套用。传入新的 mapping 时应包含本次完整映射（不会与旧映射隐式合并）。

输出 `runId`、不可直接编辑的 `planFile`、`preview`、`validationIssues`、`profileChanges`。计划包含完整来源和归一化逐日数据，JSON 摘要使用 SHA-256，键排序稳定；发现时间不改变相同业务计划的 digest。原始文件保留在原路径，提交前会重新读取并校验 SHA-256，移动/修改文件后重新构建计划。

未解决预览的人员计数附带 `countsFinal:false` 和 `unresolved` 数量；不能把尚未识别的单元格当作上班或休息。相同的校验诊断按来源和内容去重。

## 确认、提交及恢复

`validate-plan` / `show-run` 输入 `{"runId":"返回的编号"}`。前者会重读源文件、重建条目并核对日期窗口和摘要；后者只读本地计划与回执，不调用上游、不自动恢复提交。

展示 `preview` 的具体范围和完整 digest、取得用户确认后，`commit-plan` 或仅 `save-profile` 使用：

```json
{
  "runId": "返回的编号",
  "confirmation": {"confirmed":true,"digest":"用户确认预览的完整摘要"}
}
```

这是一项 Agent 交互约定，不是防恶意调用者的认证机制。不要从未确认的泛泛请求生成 confirmation。

成功自动保存 profile；`save-profile` 允许只保存确认映射而不上传。`show-run.result.execution.commits` 区分每次正式写入的意图、人员、类型、业务确认和核对结果。完整响应位于本地 `executions/<digest>.json`；stdout 只给核对摘要，未核实项显示数量和例子。

同数据目录、同账号/门店/月份使用跨进程排他锁；冲突返回 `SCOPE_BUSY`，避免临时缓存交错，并非自动排队。不同设备/数据目录没有全局锁。崩溃会保留锁；先确认进程结束、通过 show-run 核对，再由维护者处理遗留锁，不能靠删回执或锁解决未知写入。默认不自动重试，已有执行记录返回原状态，成功计划不会再次正式提交；部分成功、未完成意图、超时必须先在排班系统人工核对。

仅当前次记录为 `failed` 或 `blocked` 且 `commits` 为空（没有任何正式提交意图）时，用户明确要求再次执行该具体计划后，可在 `commit-plan` 输入中增加 `"retryPreparation":true`，并提供相同计划的 `confirmation`。执行器重新校验文件、月份、摘要及当前目录，重新准备缓存；旧失败的运行编号、状态、错误与时间保存在 `preparationFailures` 中。任意一次正式意图（包括业务拒绝）都会阻止该入口，返回 `PREPARATION_RETRY_NOT_ALLOWED`，不会发送请求。不要自动添加此标志，也不要删除记录或改 digest 绕过限制。

数据目录也可用 `SIRLOIN_SCHEDULE_DATA_DIR` 指定，优先级 `--data-dir` > 环境变量 > 用户主目录默认。包括版本化 profiles、snapshots、runs、executions、locks。备份/迁移整个数据目录；不要放在 Skill 安装目录内，不要提交含员工数据的目录至版本库。
