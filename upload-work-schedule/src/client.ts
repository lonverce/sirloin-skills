import { CookieJar } from "tough-cookie";
import {
  assertSnapshot,
  DataStore,
  Employee,
  Problem,
  requireThat,
  Shift,
  Snapshot,
  Target,
  targetIssues,
} from "./core.js";
import type { Plan } from "./plan.js";

export const COMMIT = "step7_CommitWorkShift";
export class Client {
  // One fresh in-memory Cookie jar per discovery/upload session; cookies never enter run/profile records.
  private jar = new CookieJar();
  base: string;
  constructor(
    public target: Target,
    options: { mockUrl?: string; timeoutMs?: number } = {},
  ) {
    this.base = "https://dearhomie.lorealchina.com";
    if (options.mockUrl) {
      const u = new URL(options.mockUrl);
      requireThat(
        u.protocol === "http:" &&
          ["127.0.0.1", "[::1]"].includes(u.hostname) &&
          u.port &&
          u.pathname === "/" &&
          !u.username &&
          !u.password &&
          !u.search &&
          !u.hash,
        "MOCK_URL",
        "mockUrl 仅允许 http://127.0.0.1:端口 或 http://[::1]:端口",
      );
      this.base = u.origin;
    }
    this.timeoutMs = options.timeoutMs ?? 30000;
    requireThat(
      Number.isInteger(this.timeoutMs) &&
        this.timeoutMs >= 20 &&
        this.timeoutMs <= 120000,
      "TIMEOUT",
      "timeoutMs 范围 20–120000",
    );
  }
  timeoutMs: number;
  get common() {
    const t = this.target;
    return {
      cid: t.account,
      brandNo: t.brand,
      storeNo: t.store,
      year: String(t.year),
      month: String(t.month),
    };
  }
  async post(step: string, body: any): Promise<any> {
    // This is the only wire boundary. Callers validate each step's Data schema before using it.
    const url = this.base + "/AllInOnePage.aspx/" + step;
    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          Accept: "application/json",
          Cookie: await this.jar.getCookieString(url),
        },
        body: JSON.stringify(body),
        redirect: "manual",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new Problem("TRANSPORT", "网络连接失败或超时", { step });
    }
    for (const cookie of response.headers.getSetCookie())
      await this.jar.setCookie(cookie, url);
    if (response.status >= 300 && response.status < 400) {
      const redirect = new URL(
        response.headers.get("location") || "/",
        this.base,
      );
      // The live page distinguishes scheduled maintenance from an expired login.
      const maintenance =
        redirect.pathname === "/zMsg.aspx" &&
        /系统维护|维护中/.test(redirect.searchParams.get("Msg") || "");
      throw new Problem(
        maintenance ? "UPSTREAM_MAINTENANCE" : "REDIRECT",
        maintenance
          ? "排班系统当前维护中，请于其开放时间使用"
          : "上游重定向，可能登录失效",
      );
    }
    requireThat(response.ok, "HTTP", "上游 HTTP 错误");
    let outer: any, api: any;
    try {
      outer = JSON.parse(await response.text());
      api = typeof outer.d === "string" ? JSON.parse(outer.d) : outer.d;
    } catch {
      throw new Problem("PROTOCOL", "上游返回非 JSON、HTML 或损坏的嵌套 JSON");
    }
    requireThat(
      api &&
        typeof api === "object" &&
        typeof api.err === "number" &&
        Object.hasOwn(api, "Data"),
      "PROTOCOL",
      "未知业务响应结构",
    );
    // Do not echo arbitrary upstream messages: they may contain authentication material or HTML.
    requireThat(
      api.err === 0,
      "BUSINESS",
      "排班系统返回业务失败，需人工检查系统提示",
    );
    let data = api.Data;
    if (typeof data === "string") {
      try {
        data = JSON.parse(data);
      } catch {
        throw new Problem("PROTOCOL", "Data 不是有效的嵌套 JSON");
      }
    }
    return { ...api, Data: data };
  }
  async login(requireStore = true) {
    const { Data: stores } = await this.post("step1_Commit", {
      cid: this.target.account,
    });
    requireThat(
      Array.isArray(stores) &&
        stores.every(
          (s) =>
            typeof s.storeNo === "string" &&
            typeof s.brandNo === "string" &&
            typeof s.name === "string",
        ),
      "STORE_SCHEMA",
      "门店列表结构无效",
    );
    if (requireStore)
      requireThat(
        stores.some(
          (s) =>
            s.storeNo === this.target.store && s.brandNo === this.target.brand,
        ),
        "STORE_ACCESS",
        "账号门店/品牌不匹配",
      );
    return stores;
  }
  async arrange() {
    const r = await this.post("step2_Commit", this.common);
    requireThat(
      r.WaiCuWFName === undefined ||
        r.WaiCuWFName === null ||
        typeof r.WaiCuWFName === "string",
      "STEP2_SCHEMA",
      "外促班次标记类型无效",
    );
    const externalShiftName = r.WaiCuWFName || undefined;
    requireThat(
      r.bNeedAddWorkShift === undefined ||
        r.bNeedAddWorkShift === null ||
        typeof r.bNeedAddWorkShift === "boolean",
      "STEP2_SCHEMA",
      "未知新员工分支标记",
    );
    if (r.bNeedAddWorkShift === true) {
      const people = offEmployees(r.Data);
      return {
        additional: true as const,
        roster: people,
        raw: r.Data,
        externalShiftName,
      };
    }
    requireThat(
      Array.isArray(r.Data) &&
        r.Data.every(
          (e: any) =>
            typeof e.employeeNo === "string" &&
            typeof e.employeeName === "string" &&
            typeof e.notInWork === "boolean",
        ),
      "ROSTER_SCHEMA",
      "未知员工名册结构",
    );
    return {
      additional: false as const,
      externalShiftName,
      roster: r.Data.map((e: any) => ({
        id: e.employeeNo,
        name: e.employeeName,
        notInWork: e.notInWork,
      })) as Employee[],
      raw: r.Data,
    };
  }
  async normal(roster: Employee[], selected: string[], plan?: Plan) {
    // All steps in this method only rebuild temporary cache. It never calls the formal commit endpoint.
    requireThat(
      selected.length > 0 &&
        new Set(selected).size === selected.length &&
        selected.every((id) => roster.some((r) => r.id === id)),
      "SCOPE",
      "参与人员不属于当前门店或存在重复",
    );
    const ids = selected.join(","),
      not = roster.filter((e) => !selected.includes(e.id)).map((e) => e.id);
    const { Data: promotions } = await this.post("step3_Commit", {
      ...this.common,
      step3Data: JSON.stringify({ InWork: ids, NotInWork: not.join(",") }),
    });
    // Live calendars include adjacent-month padding and may omit year, unlike the old C# DTO.
    // Accept that observed shape but still reject unknown field types and selected current-month dates.
    requireThat(
      Array.isArray(promotions) &&
        promotions.every(
          (p) =>
            p &&
            Number.isInteger(p.month) &&
            p.month >= 1 &&
            p.month <= 12 &&
            (p.year === undefined || Number.isInteger(p.year)) &&
            (p.day === undefined ||
              (Number.isInteger(p.day) && p.day >= 1 && p.day <= 31)) &&
            typeof p.selected === "boolean",
        ),
      "PROMOTION_SCHEMA",
      "促销日结构无效",
    );
    requireThat(
      !promotions.some(
        (p) =>
          (p.year === undefined || p.year === this.target.year) &&
          p.month === this.target.month &&
          p.selected,
      ),
      "PROMOTION_UNSUPPORTED",
      "系统存在已选促销日，沿用现有客户端限制，停止而不覆盖",
    );
    const { Data: off } = await this.post("step4_Commit", {
      ...this.common,
      employees: ids,
      step4Data: "",
    });
    const offRoster = offEmployees(off);
    exactSet(
      offRoster.map((e) => e.id),
      selected,
      "step4",
    );
    const restDays = (id: string) =>
      plan
        ? restFor(plan, id)
        : splitDays(off.BAList.find((e: any) => e.id === id).restDays);
    const { Data: rest } = await this.post("step5_Commit", {
      ...this.common,
      employees: ids,
      step5Data: JSON.stringify(
        selected.map((id) => ({ id, restWeeks: [], restDays: restDays(id) })),
      ),
    });
    requireThat(
      Array.isArray(rest?.BAList) &&
        rest.BAList.every(
          (e: any) =>
            typeof e.employeeNo === "string" && typeof e.FreeDays === "string",
        ),
      "REST_SCHEMA",
      "调休响应无效",
    );
    exactSet(
      rest.BAList.map((e: any) => e.employeeNo),
      selected,
      "step5",
    );
    const { Data: pre } = await this.post("step6_Commit", {
      ...this.common,
      employees: ids,
      promotionDay: "",
      step6FreeDays: JSON.stringify(
        rest.BAList.map((e: any) => ({
          empNo: e.employeeNo,
          Days: e.FreeDays,
        })),
      ),
    });
    validatePre(pre, selected);
    return pre;
  }
  async additional(roster: Employee[], plan?: Plan) {
    const ids = roster.map((e) => e.id);
    requireThat(
      ids.length > 0 && new Set(ids).size === ids.length,
      "ADDITIONAL_SCHEMA",
      "补录人员为空或重复",
    );
    if (plan)
      requireThat(
        ids.every((id) => plan.inWork.includes(id)),
        "MISSING_ADDITIONAL_EMPLOYEE",
        "系统要求补录计划外员工；停止，不能扩大范围",
      );
    const { brandNo, ...common } = this.common;
    const { Data: rest } = await this.post("AddStep1_Commit", {
      ...common,
      employees: ids.join(","),
      AddStep1Data: JSON.stringify(
        ids.map((id) => ({
          id,
          restWeeks: [],
          restDays: plan ? restFor(plan, id) : [],
        })),
      ),
    });
    requireThat(Array.isArray(rest?.BAList), "REST_SCHEMA", "补录休假响应无效");
    exactSet(
      rest.BAList.map((e: any) => e.employeeNo),
      ids,
      "AddStep1",
    );
    const { Data: pre } = await this.post("AddStep2_Commit", {
      ...this.common,
      employees: ids.join(","),
    });
    validatePre(pre, ids);
    return pre;
  }
  commitBody(plan: Plan, ids: string[], sType: "1" | "2") {
    const data = Object.fromEntries(
      ids.map((id) => [
        id,
        plan.employees
          .find((e) => e.id === id)!
          .days.filter((d) => d.kind === "shift")
          .map(
            (d) =>
              `${d.day},${d.shiftId},${d.preOt.toFixed(1)},${d.postOt.toFixed(1)}`,
          )
          .join("|"),
      ]),
    );
    return {
      ...this.common,
      employees: ids.join(","),
      sType,
      step7Data: JSON.stringify(data),
      dataWaiCuShopInfo: JSON.stringify(
        Object.fromEntries(ids.map((id) => [id, []])),
      ),
    };
  }
}
export function exactSet(actual: string[], expected: string[], step: string) {
  requireThat(
    new Set(actual).size === actual.length &&
      actual.length === expected.length &&
      expected.every((id) => actual.includes(id)),
    "UPSTREAM_SCOPE",
    `${step} 返回人员与本次范围不同`,
    { actual, expected },
  );
}
export function splitDays(s: string) {
  requireThat(
    typeof s === "string" && /^((\d{1,2})(,\d{1,2})*)?$/.test(s),
    "REST_DAYS",
    "未知休假日格式",
  );
  return s ? s.split(",") : [];
}
export function offEmployees(data: any): Employee[] {
  requireThat(
    Array.isArray(data?.BAList) &&
      data.BAList.every(
        (e: any) =>
          typeof e.id === "string" &&
          typeof e.name === "string" &&
          typeof e.restDays === "string",
      ),
    "OFF_SCHEMA",
    "未知休假/补录人员响应",
  );
  return data.BAList.map((e: any) => ({ id: e.id, name: e.name }));
}
export function validatePre(pre: any, ids: string[]) {
  requireThat(
    Array.isArray(pre?.BAList) && Array.isArray(pre?.WorkShift),
    "PRE_SCHEMA",
    "未知班次目录响应",
  );
  exactSet(
    pre.BAList.map((e: any) => e.employeeNo),
    ids,
    "pre-arrangement",
  );
  requireThat(
    pre.BAList.every(
      (e: any) =>
        typeof e.employeeNo === "string" && typeof e.name === "string",
    ),
    "PRE_SCHEMA",
    "未知参与人员结构",
  );
  assertSnapshot({
    schemaVersion: 1,
    roster: pre.BAList.map((e: any) => ({ id: e.employeeNo, name: e.name })),
    shifts: pre.WorkShift,
  } as Snapshot);
}

/** Current upstream metadata can describe constraints the legacy upload payload cannot express. */
export function preparationIssues(
  pre: any,
): NonNullable<Snapshot["preparationIssues"]> {
  const issues: NonNullable<Snapshot["preparationIssues"]> = [];
  const selected = new Set(
    pre.BAList.map((employee: any) => employee.employeeNo),
  );
  // Empty observed values are supported. Nonempty leave/external/audit state requires protocol review;
  // sending [] for outside-store assignments must never silently erase an existing assignment.
  for (const field of ["arrLeaves", "arrLeaveWFName"]) {
    if (pre[field] === undefined) continue;
    if (
      !pre[field] ||
      typeof pre[field] !== "object" ||
      Array.isArray(pre[field])
    ) {
      issues.push({ code: "UNSUPPORTED_PREPARATION_STATE", field });
      continue;
    }
    for (const [employee, value] of Object.entries(pre[field])) {
      if (!selected.has(employee)) continue;
      const empty =
        field === "arrLeaves"
          ? Array.isArray(value) && value.length === 0
          : !!value &&
            typeof value === "object" &&
            Object.keys(value).length === 0;
      if (!empty)
        issues.push({ code: "UNSUPPORTED_LEAVE_STATE", employee, field });
    }
  }
  for (const employee of pre.BAList) {
    if (employee.WaiCuShopInfo === undefined) continue;
    // Observed live: existing month uses "[]", untouched next month uses the empty string.
    if (
      typeof employee.WaiCuShopInfo === "string" &&
      !employee.WaiCuShopInfo.trim()
    )
      continue;
    let assignments;
    try {
      assignments = JSON.parse(employee.WaiCuShopInfo);
    } catch {
      assignments = null;
    }
    if (!Array.isArray(assignments) || assignments.length)
      issues.push({
        code: "UNSUPPORTED_EXTERNAL_ASSIGNMENT",
        employee: employee.employeeNo,
        field: "WaiCuShopInfo",
      });
  }
  if (
    pre.objAuditStatus !== undefined &&
    (!pre.objAuditStatus ||
      typeof pre.objAuditStatus !== "object" ||
      Array.isArray(pre.objAuditStatus) ||
      Object.keys(pre.objAuditStatus).length)
  )
    issues.push({ code: "UNSUPPORTED_AUDIT_STATE", field: "objAuditStatus" });
  return issues;
}
function restFor(plan: Plan, id: string) {
  const e = plan.employees.find((e) => e.id === id);
  requireThat(e, "EMPLOYEE_MISSING", "计划缺少人员");
  return e.days.filter((d) => d.kind === "rest").map((d) => String(d.day));
}
export async function discover(
  target: Target,
  data: DataStore,
  options: {
    mockUrl?: string;
    timeoutMs?: number;
    rosterBaseline?: Snapshot;
  } = {},
) {
  // Discovery may be repeated without user approval: neither branch can invoke COMMIT here.
  requireThat(
    !targetIssues(target).length,
    "TARGET",
    targetIssues(target).join("; "),
  );
  return data.withLock(target, async () => {
    const client = new Client(target, options),
      stores = await client.login(),
      arr = await client.arrange();
    let selected = arr.additional
      ? arr.roster.map((e) => e.id)
      : arr.roster.filter((e) => !e.notInWork).map((e) => e.id);
    // Discovery only prepares temporary cache. A previously excluded whole store still needs a catalog;
    // selecting it here does not expand the later confirmed plan's formal participation scope.
    if (!arr.additional && !selected.length)
      selected = arr.roster.map((e) => e.id);
    requireThat(
      selected.length,
      "ROSTER_EMPTY",
      "门店名册为空，无法发现班次配置",
    );
    const pre = arr.additional
      ? await client.additional(arr.roster)
      : await client.normal(arr.roster, selected);
    let roster = arr.roster,
      rosterComplete = !arr.additional;
    if (arr.additional && options.rosterBaseline) {
      const b = options.rosterBaseline;
      assertSnapshot(b);
      requireThat(
        b.rosterComplete &&
          ["account", "brand", "store"].every(
            (k) => (b.target as any)[k] === (target as any)[k],
          ),
        "ROSTER_BASELINE",
        "基准必须是同账号/门店/品牌的完整快照",
      );
      roster = [
        ...b.roster.filter((r) => !arr.roster.some((n) => n.id === r.id)),
        ...arr.roster,
      ];
      rosterComplete = true;
    }
    const constraints = preparationIssues(pre);
    const snapshot: Snapshot = {
      schemaVersion: 1,
      endpoint: client.base,
      target,
      roster,
      rosterComplete,
      shifts: pre.WorkShift as Shift[],
      branch: arr.additional ? "additional" : "normal",
      calendar: pre.Calendar,
      discoveredAt: new Date().toISOString(),
      ...(arr.externalShiftName
        ? { externalShiftName: arr.externalShiftName }
        : {}),
      ...(constraints.length ? { preparationIssues: constraints } : {}),
    };
    assertSnapshot(snapshot);
    return {
      stores,
      snapshot,
      issues: [
        ...(snapshot.preparationIssues ?? []),
        ...(rosterComplete
          ? []
          : [
              {
                code: "FULL_ROSTER_REQUIRED",
                message:
                  "仅可见补录人员。需之前完整普通快照作为 rosterBaseline；首次使用且无基准时停止，不伪造全店名册。",
              },
            ]),
      ],
    };
  });
}
