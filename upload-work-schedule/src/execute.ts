import path from "node:path";
import {
  bindingChanges,
  DataStore,
  hash,
  Problem,
  readJSON,
  requireThat,
  Snapshot,
  Status,
  writeJSON,
} from "./core.js";
import { Client, COMMIT, exactSet, preparationIssues } from "./client.js";
import { Plan, planHash, saveProfile, validatePlan } from "./plan.js";

interface CommitRecord {
  sType: "1" | "2";
  employees: string[];
  intentAt: string;
  requestDigest: string;
  state: "pending" | "acknowledged" | "rejected";
  receivedAt?: string;
  response?: any;
  verification?: Verification;
  error?: string;
}
export interface Execution {
  schemaVersion: 1;
  digest: string;
  runId: string;
  status: Status;
  commits: CommitRecord[];
  error?: { code: string; message: string; details?: unknown };
  updatedAt: string;
  preparationFailures?: Pick<
    Execution,
    "runId" | "status" | "error" | "updatedAt"
  >[];
}
interface Verification {
  status: "matched" | "incomplete" | "mismatch";
  checked: number;
  differences: any[];
  unverified: any[];
  saveCount?: number;
}
const ledgerFile = (data: DataStore, digest: string) =>
  path.join(data.root, "executions", digest + ".json");
export async function readExecution(
  data: DataStore,
  digest: string,
): Promise<Execution | null> {
  requireThat(/^[a-f0-9]{64}$/.test(digest), "DIGEST", "无效摘要");
  try {
    const state: Execution = await readJSON(ledgerFile(data, digest));
    requireThat(
      state.schemaVersion === 1 && state.digest === digest,
      "EXECUTION_SCHEMA",
      "执行记录版本或摘要不匹配",
    );
    // A crashed process may have sent a request. Its pending intent is never evidence of failure.
    if (state.commits.some((c) => c.state === "pending"))
      state.status = "result-unknown";
    else if (state.status === "submitting")
      state.status = state.commits.some((c) => c.state === "acknowledged")
        ? "partial-success"
        : "blocked";
    return state;
  } catch (e: any) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
export async function commitPlan(
  plan: Plan,
  runId: string,
  confirmation: { confirmed: boolean; digest: string },
  data: DataStore,
  options: {
    mockUrl?: string;
    timeoutMs?: number;
    retryPreparation?: boolean;
  } = {},
) {
  requireThat(
    options.retryPreparation === undefined ||
      typeof options.retryPreparation === "boolean",
    "RETRY_OPTION",
    "retryPreparation 必须是布尔值",
  );
  requireThat(
    confirmation?.confirmed === true && confirmation.digest === plan.digest,
    "CONFIRMATION_REQUIRED",
    "必须先展示精确计划并取得用户确认；确认摘要需完全一致",
  );
  const { digest, ...body } = plan;
  requireThat(planHash(body) === digest, "DIGEST_MISMATCH", "计划摘要不匹配");
  const client = new Client(plan.target, options);
  requireThat(
    client.base === plan.snapshot.endpoint,
    "ENDPOINT_CHANGED",
    "执行端点与配置发现不同；模拟计划不能用于真实提交",
  );
  return data.withLock(plan.target, async () => {
    const previous = await readExecution(data, plan.digest);
    if (previous) {
      if (!options.retryPreparation) return { ...previous, reused: true };
      // Even a rejected step7 is a formal intent. Only preparation-only failures may start again.
      requireThat(
        previous.commits.length === 0 &&
          ["failed", "blocked"].includes(previous.status),
        "PREPARATION_RETRY_NOT_ALLOWED",
        "仅可重试没有任何正式提交意图的前置失败；已有写入或结果未知需人工核对",
      );
    }
    // History remains readable after the upload month expires or the employee moves the source file.
    // Only a new execution needs the current file, calendar window and full validation.
    const issues = await validatePlan(plan);
    requireThat(!issues.length, "PLAN_INVALID", "计划未通过校验", issues);
    const state: Execution = {
      schemaVersion: 1,
      digest: plan.digest,
      runId,
      status: "submitting",
      commits: [],
      updatedAt: new Date().toISOString(),
      ...(previous
        ? {
            preparationFailures: [
              ...(previous.preparationFailures ?? []),
              {
                runId: previous.runId,
                status: previous.status,
                error: previous.error,
                updatedAt: previous.updatedAt,
              },
            ],
          }
        : {}),
    };
    const persist = async () => {
      state.updatedAt = new Date().toISOString();
      await writeJSON(ledgerFile(data, plan.digest), state);
    };
    await persist();
    try {
      await client.login();
      const additionalIds = new Set<string>();
      let finished = false;
      // An upstream loop must not produce repeated formal writes. At most one additional branch is supported.
      for (let turn = 0; turn < 2; turn++) {
        const arrangement = await client.arrange();
        let pre: any, ids: string[], sType: "1" | "2";
        if (arrangement.additional) {
          requireThat(
            !additionalIds.size,
            "REPEATED_ADDITIONAL",
            "上游重复要求补录；停止，不能重复提交已写入人员",
          );
          ids = arrangement.roster.map((e) => e.id);
          requireThat(
            ids.every((id) => plan.inWork.includes(id)),
            "MISSING_ADDITIONAL_EMPLOYEE",
            "系统要求计划外新员工，停止并重新确认范围",
          );
          checkBindings(plan, arrangement.roster, plan.snapshot.shifts, ids);
          pre = await client.additional(arrangement.roster, plan);
          sType = "2";
        } else {
          // Check the full roster, including excluded employees: adding/removing someone changes the preview.
          exactSet(
            arrangement.roster.map((r) => r.id),
            plan.snapshot.roster.map((r) => r.id),
            "current full roster",
          );
          checkBindings(
            plan,
            arrangement.roster,
            plan.snapshot.shifts,
            plan.snapshot.roster.map((r) => r.id),
          );
          ids = plan.inWork;
          pre = await client.normal(arrangement.roster, ids, plan);
          sType = "1";
        }
        checkBindings(
          plan,
          pre.BAList.map((e: any) => ({ id: e.employeeNo, name: e.name })),
          pre.WorkShift,
          ids,
        );
        const unsupported = preparationIssues(pre);
        // A new outside-store shift also needs destination-store data, even if current assignments are empty.
        const external = pre.WorkShift.find(
          (shift: any) => shift.name === arrangement.externalShiftName,
        );
        if (
          external &&
          plan.employees
            .filter((e) => ids.includes(e.id))
            .some((e) =>
              e.days.some(
                (d) => d.kind === "shift" && d.shiftId === external.id,
              ),
            )
        )
          unsupported.push({
            code: "UNSUPPORTED_EXTERNAL_ASSIGNMENT",
            field: "WaiCuWFName",
          });
        requireThat(
          !unsupported.length,
          "UNSUPPORTED_PREPARATION_STATE",
          "上游存在未支持的请假、外促或审核配置；停止以免覆盖，需核实当前协议",
          unsupported,
        );
        const body = client.commitBody(plan, ids, sType);
        const record: CommitRecord = {
          sType,
          employees: ids,
          intentAt: new Date().toISOString(),
          requestDigest: hash(body),
          state: "pending",
        };
        state.commits.push(record);
        // The durable intent precedes the only API that writes schedules. No transport retry is allowed.
        await persist();
        let result: any;
        try {
          result = await client.post(COMMIT, body);
        } catch (e) {
          if (e instanceof Problem && e.code === "BUSINESS") {
            record.state = "rejected";
            record.error = e.code;
            await persist();
          }
          throw e;
        }
        record.state = "acknowledged";
        record.receivedAt = new Date().toISOString();
        record.response = result.Data;
        record.verification = verifyResult(result.Data, plan, ids);
        await persist();
        requireThat(
          record.verification.status !== "mismatch",
          "VERIFICATION_MISMATCH",
          "上游已确认写入，但返回数据与计划不符；检查回执，勿重提",
        );
        if (sType === "1") {
          finished = true;
          break;
        }
        ids.forEach((id) => additionalIds.add(id));
      }
      requireThat(finished, "NORMAL_NOT_COMPLETED", "补录之后未完成普通流程");
      state.status = "succeeded";
      await persist();
      await saveProfile(plan, data);
    } catch (e: any) {
      state.status = state.commits.some((c) => c.state === "pending")
        ? "result-unknown"
        : state.commits.some((c) => c.state === "acknowledged")
          ? "partial-success"
          : "failed";
      state.error = {
        code: e instanceof Problem ? e.code : "LOCAL_ERROR",
        message:
          e instanceof Problem ? e.message : "本地执行失败；请检查运行记录",
        ...(e instanceof Problem && e.details ? { details: e.details } : {}),
      };
      await persist();
    }
    return state;
  });
}
function checkBindings(
  plan: Plan,
  roster: Snapshot["roster"],
  shifts: Snapshot["shifts"],
  ids: string[],
) {
  const used = [
    ...new Set(
      plan.employees
        .filter((e) => ids.includes(e.id))
        .flatMap((e) =>
          e.days.filter((d) => d.kind === "shift").map((d) => d.shiftId),
        ),
    ),
  ];
  const changed = bindingChanges(
    plan.snapshot,
    { ...plan.snapshot, roster, shifts },
    ids,
    used,
  );
  requireThat(
    !changed.length,
    "BINDINGS_CHANGED",
    "当前员工姓名或班次 ID/名称/时间发生变化，需重新分析和确认",
    changed,
  );
}
function shiftHours(shift: Snapshot["shifts"][number]): number | undefined {
  const parse = (s: string) => {
    const m = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  };
  const from = parse(shift.startTime),
    to = parse(shift.endTime);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return undefined;
  return ((to - from + 1440) % 1440) / 60;
}
export function verifyResult(
  response: any,
  plan: Plan,
  ids: string[],
): Verification {
  // Acknowledgement and verification are different facts. Missing response fields remain unverified.
  const v: Verification = {
    status: "matched",
    checked: 0,
    differences: [],
    unverified: [],
  };
  const missing = (field: string, employee?: string, day?: number) =>
    v.unverified.push({
      field,
      ...(employee ? { employee } : {}),
      ...(day ? { day } : {}),
    });
  if (!response || typeof response !== "object" || Array.isArray(response)) {
    missing("response");
    v.status = "incomplete";
    return v;
  }
  if (typeof response.SaveCount === "number") v.saveCount = response.SaveCount;
  else missing("SaveCount");
  if (typeof response.TotalDays === "number") {
    v.checked++;
    if (response.TotalDays !== plan.employees[0].days.length)
      v.differences.push({ field: "TotalDays", actual: response.TotalDays });
  } else missing("TotalDays");
  if (Array.isArray(response.BAList)) {
    const actual = response.BAList.map((e: any) => e.empNo);
    if (
      actual.length !== ids.length ||
      new Set(actual).size !== actual.length ||
      ids.some((id) => !actual.includes(id))
    )
      v.differences.push({ field: "BAList", expected: ids, actual });
    else v.checked++;
    for (const e of response.BAList) {
      const expected = plan.employees.find((p) => p.id === e.empNo);
      if (expected && e.name !== undefined) {
        v.checked++;
        if (e.name !== expected.name)
          v.differences.push({
            field: "BAList.name",
            employee: e.empNo,
            expected: expected.name,
            actual: e.name,
          });
      }
    }
  } else missing("BAList");
  if (response.BAData && typeof response.BAData === "object") {
    const extra = Object.keys(response.BAData).filter(
      (id) => !ids.includes(id),
    );
    if (extra.length)
      v.differences.push({ field: "BAData.extraEmployees", actual: extra });
  }
  for (const e of plan.employees.filter((e) => ids.includes(e.id))) {
    const returned = response.BAData?.[e.id];
    for (const d of e.days) {
      const r = returned?.["Day" + d.day];
      if (!r || typeof r !== "object") {
        missing("day", e.id, d.day);
        continue;
      }
      if (typeof r.noWorkShift === "boolean") {
        v.checked++;
        if (r.noWorkShift !== (d.kind === "rest"))
          v.differences.push({
            employee: e.id,
            day: d.day,
            field: "noWorkShift",
            actual: r.noWorkShift,
          });
      } else missing("noWorkShift", e.id, d.day);
      if (d.kind !== "shift") continue;
      const shift = plan.snapshot.shifts.find((s) => s.id === d.shiftId)!;
      if (typeof r.workShiftName === "string") {
        v.checked++;
        if (r.workShiftName !== shift.name)
          v.differences.push({
            employee: e.id,
            day: d.day,
            field: "workShiftName",
            expected: shift.name,
            actual: r.workShiftName,
          });
      } else missing("workShiftName", e.id, d.day);
      // The documented response has no shift ID or separate pre/post overtime fields.
      missing("shiftId/preOt/postOt", e.id, d.day);
      const hours = shiftHours(shift),
        actual = String(r.workShiftHour ?? "");
      if (hours !== undefined && /^\d+(\.\d+)?$/.test(actual)) {
        v.checked++;
        const expected = hours + d.preOt + d.postOt;
        if (Math.abs(Number(actual) - expected) > 0.001)
          v.differences.push({
            employee: e.id,
            day: d.day,
            field: "workShiftHour",
            expected,
            actual,
          });
      } else missing("workShiftHour", e.id, d.day);
    }
  }
  v.status = v.differences.length
    ? "mismatch"
    : v.unverified.length
      ? "incomplete"
      : "matched";
  return v;
}
