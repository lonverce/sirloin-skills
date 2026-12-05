# 排班协议与业务规则 v1

协议迁移依据为已有客户端及状态机，未访问真实账号。生产主机固定 `https://dearhomie.lorealchina.com`，所有请求 POST JSON 到 `/AllInOnePage.aspx/<method>`，自动重定向关闭；Cookie 在每次独立会话的内存 jar 中维护。HTTP 200 不代表业务成功：解析外层 `d`（JSON 对象或 JSON 字符串）→ `{err,RtnMsg,Data}` → Data（对象或再次编码的 JSON）。仅数值 `err=0` 成功；未知结构、HTML、重定向、业务失败均停止。不回显任意 RtnMsg，避免把认证信息/HTML带入日志。

用户确认的业务事实：step1–step6、AddStep1/2 只改变临时缓存，可以在分析时反复自动执行。**唯一正式写入接口为 step7_CommitWorkShift，所有 sType 都是正式写入。** `NotInWorkList` 是全店中不参与本次上传的人员；不是失败人员或整月休息。

公共字段 C：`{cid,brandNo,storeNo,year,month}`。所有系统 ID 和 year/month 在请求中保持字符串。数组由内层 JSON 字符串或逗号串表达，不能用前端 UUID 代替真实 ID。

| 方法 | C 以外的输入 | 关键输出 |
|---|---|---|
| step1_Commit | 仅 `{cid}`，不传其他公共字段 | Data 字符串，门店 `storeNo,name,brandNo` |
| step2_Commit | C | `bNeedAddWorkShift`；普通 Data 为人员 JSON 字符串：`employeeNo,employeeName,notInWork`；补录 Data 为休假对象 |
| step3_Commit | `step3Data=JSON.stringify({InWork:"id,id",NotInWork:"id"})` | 促销日 JSON 字符串，`day,month,selectOn,selected`，部分旧 DTO 含 year；实际响应可不含 year |
| step4_Commit | `employees`, `step4Data` 促销日数字逗号串 | `{workDay,Calendar,BAList:[{id,name,restDays,restWeek,...}]}` |
| step5_Commit | `employees`, `step5Data=JSON.stringify([{id,restWeeks:[],restDays:["1"]}])` | `{Calendar,BAList:[{employeeNo,name,restTime,FreeDays}]}` |
| step6_Commit | `employees`, `promotionDay`, `step6FreeDays=JSON.stringify([{empNo,Days}])` | PreArrangement |
| AddStep1_Commit | C 去掉 brandNo，加 `employees,AddStep1Data`；条目同 step5 | 调休对象 |
| AddStep2_Commit | C 加 `employees` | PreArrangement |
| step7_CommitWorkShift | C 加 `employees,sType,step7Data,dataWaiCuShopInfo` | CommitResult |

PreArrangement：`{Calendar,WorkShift:[{id,name,startTime,endTime,share}],restDays,workDay,BAList:[{employeeNo,name,value}]}`。每一步返回人员必须与当前参与人员完全一致，出现额外/缺失人员会停止。

2026-12-05 按真实接口字段补充确认：step2 另有字符串 `WaiCuWFName`，指定“外促支援”班次；step5 人员另有大写 `RestDays` 字段（调休请求仍使用 `FreeDays`，不混用大小写）。step6 另有 `arrLeaves`、`arrLeaveWFName`、`objAuditStatus`、`ThisMonthPublicHolidays`、`AllWaiCuShop`，其 BAList 另有字符串 `WaiCuShopInfo`：12 月为空 JSON 数组字符串 `"[]"`，尚未配置的 1 月为 `""`，两种都表示当前无外促分配。本次账号的请假数组/名称对象、审核对象均为空。这些扩展字段不能当成已理解的业务规则：非空请假/审核/外促状态先停止复核；新增外促班次也需要目标门店，不支持仅传空数组。门店候选列表等未使用的扩展字段可忽略，不靠猜测映射为提交字段。

正式提交 `step7Data` 为 JSON 字符串：`{"员工ID":"2,班次ID,0.0,2.0|3,班次ID,0.0,0.0"}`，每天一段 `日,班次ID,早加班,晚加班`；休息日不在串内。加班固定一位小数。`dataWaiCuShopInfo=JSON.stringify({"员工ID":[]})`。只有本次参与员工有条目，未参与员工不造空排班。

CommitResult：`{storeName,SaveCount,TotalDays,BAList:[{empNo,name}],BAData:{"员工ID":{Day1:{workShiftName,workShiftHour,noWorkShift},...}}}`。
SaveCount 保持原始提交次数含义；不是成功员工/日条目数量。核对包括实际提供的员工集合/姓名、自然日数、逐日休息标记、班次名称及可解读的工时；工时比较以班次起止差（支持跨午夜）+早晚加班为依据。若未来系统的工时包含另行扣除规则，需要根据真实协议调整，不能猜测。响应未提供班次 ID、独立早/晚加班字段，始终列为未核实；缺少逐日数据同样列明。核对失败会保留已确认写入并停止，不重提；字段不足仍可报告“系统已确认，核对不完整”，不宣称全量一致。

## 两条流程

发现普通配置：step1 → step2 → 选择名册中当前非 notInWork 人员 → step3 → step4 → step5 保留原 restDays → step6 保留服务器返回 FreeDays → 快照。发现补录配置：step1 → step2 → AddStep1（临时 restDays=[]）→ AddStep2 → 快照。两条发现路径都没有 step7。

正式普通上传：新会话 step1 → step2 → 复核完整名册 → step3（确认参与集及补集）→ step4 → step5（计划休息日）→ step6（保留调休值）→ 复核班次/人员 → 持久化意图 → step7 `sType="1"` → 保存回执及核对。

正式补录：step1 → step2 要求补录 → 确保所需人员都在确认计划内 → AddStep1（计划休息日）→ AddStep2 → 复核 → 记录意图 → step7 `sType="2"` → 记录回执 → 回到 step2 → 完成普通路径。首版支持一个补录批次；重复要求补录时停止，防止死循环和重复写入。

补录阶段只返回新员工，不能伪称已获取全店名册。首次冷启动且无完整普通快照时返回待解决项；有同账号/品牌/门店的完整基准后可合并新员工。补录后的普通响应必须与确认的完整名册一致，否则报告已写入的新员工部分，停止普通提交。基准的新鲜度由实际执行复核保证，无法保证此前 sType=2 尚未写入时就取得上游隐藏的名册。

沿用现有后端的限制：当 step3 返回当月已选促销日时停止 `PROMOTION_UNSUPPORTED`，不擅自清空；调休 FreeDays 保留系统值。月份校验为上海时区次日所在月和后一个月，不采用前端 23 日切换。

## 执行记录与人工核对

正式请求前写入并 fsync 意图，响应后保存每段回执；网络异常或遗留 pending 意图为 `result-unknown`。已经补录成功、后续失败为 `partial-success`；普通流程尚未调用正式接口的错误为 `failed`。正式接口明确业务拒绝记录 rejected；无法可靠判断的 HTTP/协议错误保留 pending。

同一 digest 的本地执行记录默认只读复用。仅 `failed`/`blocked` 且没有任何正式提交意图的前置失败，可在用户明确要求重试具体计划后使用 `retryPreparation:true`；需重新校验并保留 `preparationFailures` 历史。任何已有正式意图（包括业务拒绝）、部分成功或未知结果均不能通过此入口重放。发现时间不影响摘要，文件/布局/映射/范围/目录变更需要重新构建确认。去重仅限同数据目录的相同计划，跨电脑/变更计划/丢失回执没有远端幂等保证。不要删除或改写记录、改 mapping 绕过去重；结果未知时到排班系统人工核对。当前没有经验证的完整远端核对端点。

已识别现网维护重定向 `/zMsg.aspx?Msg=...维护中...`，返回 `UPSTREAM_MAINTENANCE`，与普通登录/未知重定向分开。未依据页面脚本推断提交协议；本轮修正以实际 API 字段为依据。
