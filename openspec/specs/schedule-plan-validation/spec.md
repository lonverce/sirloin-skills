# schedule-plan-validation Specification

## Purpose
TBD - created by archiving change add-local-schedule-upload-skill. Update Purpose after archive.
## Requirements
### Requirement: Deterministic workbook extraction with source references

系统 SHALL 支持 `.xlsx`，根据明确的工作表与布局描述提取全部选定员工及日期区域，保留单元格原始值、类型和坐标。系统 MUST 支持通过交互明确布局，不仅依赖现有前端的固定行号；不得执行宏、公式或将单元格文字当作 Agent 指令。

#### Scenario: Read an alternative workbook layout

- **WHEN** 用户确认与旧固定模板不同的姓名列、日期区域和员工行范围
- **THEN** 脚本按该布局完整读取数据，所有诊断能够定位至工作表及原单元格

#### Scenario: Workbook input cannot be interpreted reliably

- **WHEN** 输入为旧 `.xls`、公式没有可用值，或选定区域缺少必要日期 / 人员信息
- **THEN** 返回明确的格式或待解决问题，不计算公式、不编造值，也不继续生成可提交计划

### Requirement: Validate calendar completeness and upload period

计划 MUST 包含明确的公历年、月及业务时区，每名参与员工恰有该月自然日数量的日条目。脚本 SHALL 校验重复 / 缺失日期、无效日期及存在的星期行，正确处理闰年。首版可上传月份 SHALL 兼容现有后端规则：`Asia/Shanghai` 下次日所在月及其后一个月，不自动采用前端 23 日切换逻辑。

#### Scenario: Validate a leap-year month

- **WHEN** 分析 2028 年 2 月的有效表格
- **THEN** 每名参与员工生成且仅生成 29 个日期对应条目，日期与星期一致

#### Scenario: Calendar cells are missing or duplicated

- **WHEN** 表格漏填、重复日期或星期与所选年月不一致
- **THEN** 计划不可提交，诊断指出具体员工、日期及单元格，不将空白视为休息

#### Scenario: Check the month window at year end

- **WHEN** 业务时区日期为 2026 年 12 月 31 日
- **THEN** 默认可上传窗口为 2027 年 1 月和 2 月，文件月份不会被静默改成该窗口中的月份

### Requirement: Match employees to real roster identifiers

系统 MUST 使用系统名册中的真实员工 ID，保持字符串标识并避免丢失前导零。有有效工号时按工号匹配；仅有姓名时要求唯一对应。模糊姓名、重名、重复员工行或表格员工不在门店名册中 SHALL 阻止提交，等待用户解决。

#### Scenario: Match a uniquely identified employee

- **WHEN** 工号与系统名册精确对应，或姓名在名册中只有一个对应人员
- **THEN** 计划绑定真实员工 ID 并保留表格人员来源，不生成新工号

#### Scenario: A name maps to multiple employees

- **WHEN** 表格中的姓名对应多个系统员工
- **THEN** 显示候选及相关单元格，要求明确选择，不自动采用第一个匹配项

### Requirement: Map shift semantics explicitly

每个有效排班符号 MUST 对应已确认的系统班次及早 / 晚加班规则，或明确的休息类型。加班 SHALL 保留现有 0.5 至 7.5 小时、0.5 小时步长的支持范围。未知符号、空白、特殊假别及加班方向不得通过猜测变成有效日条目。

#### Scenario: Clarify overtime direction

- **WHEN** 首次遇到 `A+2` 且没有已经确认的加班方向
- **THEN** Agent 询问是早加班还是晚加班，脚本在确认后才生成对应字段

#### Scenario: Distinguish rest from missing information

- **WHEN** `OFF` 已被确认表示休息，而另一排班单元格为空或包含未定义的 `培训`
- **THEN** 只将 `OFF` 生成为休息，其他单元格保留待解决状态并阻止提交

### Requirement: Compute participation scope without inventing schedules

系统 SHALL 将本次选中且成功匹配的员工 ID 作为 `InWorkList`，将当前门店全体员工 ID 减去该集合得到 `NotInWorkList`。两集合 MUST 不相交且覆盖门店名册；未参与人员不得生成本次排班或整月休息数据。

#### Scenario: Upload a subset of the store roster

- **WHEN** 门店有张三、李四和王五，而本次只选中并匹配张三和李四
- **THEN** 张三和李四进入 `InWorkList`，王五进入 `NotInWorkList`，王五不被视为异常，也不生成其日条目

#### Scenario: An unmatched workbook employee remains unresolved

- **WHEN** 表格包含无法匹配门店名册的员工
- **THEN** 该问题阻止提交，不能通过将该行忽略或归入 `NotInWorkList` 获得有效计划

### Requirement: Immutable validated plans bind confirmation and execution

计划 SHALL 包含版本、源文件摘要、布局、目标账号 / 门店 / 品牌 / 月份、真实系统绑定、参与范围和全部日条目，并提供稳定摘要。脚本 MUST 在提交前重新校验计划结构、目录绑定及摘要；休息与未解析条目必须能够区分。

#### Scenario: Validate a complete plan

- **WHEN** 所有来源、映射、范围及日条目均通过校验
- **THEN** 生成稳定摘要及可提交状态，相同业务内容的规范化序列化得到相同摘要

#### Scenario: Detect a stale or modified plan

- **WHEN** 计划被修改或目标系统的人员 / 班次变化使原绑定失效
- **THEN** 拒绝使用旧摘要提交，返回具体差异供重新构建及确认

