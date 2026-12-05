import {
  assertSnapshot,
  bindingChanges,
  canonical,
  DataStore,
  daysIn,
  fileHash,
  hash,
  requireThat,
  Snapshot,
  Target,
  targetIssues,
} from "./core.js";
import { CellSource, extract, Extraction, Layout } from "./workbook.js";

export type Mapping =
  | { kind: "rest"; label: string }
  | { kind: "shift"; shiftId: string; preOt?: number; postOt?: number };
export interface OvertimeRule {
  baseSymbol: string;
  direction: "pre" | "post";
}
export type PlanDay =
  | { day: number; kind: "rest"; label: string; source: CellSource }
  | {
      day: number;
      kind: "shift";
      shiftId: string;
      preOt: number;
      postOt: number;
      source: CellSource;
    }
  | { day: number; kind: "unresolved"; source: CellSource };
export interface Plan {
  schemaVersion: 1;
  target: Target;
  timezone: "Asia/Shanghai";
  source: Extraction;
  snapshot: Snapshot;
  mapping: Record<string, Mapping>;
  overtimeRules: OvertimeRule[];
  employeeBindings: Record<string, string>;
  inWork: string[];
  notInWork: string[];
  employees: {
    id: string;
    name: string;
    source: CellSource;
    days: PlanDay[];
  }[];
  issues: any[];
  digest: string;
}
/** Discovery time is audit metadata, not a new business instruction or permission to resubmit. */
export function planHash(body: Omit<Plan, "digest">): string {
  const { discoveredAt, ...snapshot } = body.snapshot;
  return hash({ ...body, snapshot });
}
const overtimeValid = (n: unknown) =>
  n === undefined ||
  n === 0 ||
  (typeof n === "number" && n >= 0.5 && n <= 7.5 && Number.isInteger(n * 2));
const mappedShiftIds = (mapping: Record<string, Mapping>): string[] => [
  ...new Set(
    Object.values(mapping)
      .filter((m) => m.kind === "shift")
      .map((m) => m.shiftId),
  ),
];
export function resolveSymbol(
  symbol: string,
  mapping: Record<string, Mapping>,
  rules: OvertimeRule[],
): Mapping | undefined {
  // "A+2" has no direction on its own. Only an explicitly confirmed base/direction rule enables it.
  if (Object.hasOwn(mapping, symbol)) return mapping[symbol];
  const matches = rules.filter(
    (r) =>
      symbol.startsWith(r.baseSymbol + "+") &&
      /^\d+(?:\.\d+)?$/.test(symbol.slice(r.baseSymbol.length + 1)),
  );
  if (matches.length !== 1) return undefined;
  const r = matches[0],
    base = mapping[r.baseSymbol],
    hours = Number(symbol.slice(r.baseSymbol.length + 1));
  if (
    !base ||
    base.kind !== "shift" ||
    !["pre", "post"].includes(r.direction) ||
    !hours ||
    !overtimeValid(hours)
  )
    return undefined;
  return { ...base, [r.direction === "pre" ? "preOt" : "postOt"]: hours };
}
export function constructPlan(
  source: Extraction,
  snapshot: Snapshot,
  mapping: Record<string, Mapping>,
  rules: OvertimeRule[] = [],
  employeeBindings: Record<string, string> = {},
): Plan {
  // Pure conversion shared by build and validation. Unmatched employees are retained as blocking issues.
  assertSnapshot(snapshot);
  const issues = [...source.issues, ...(snapshot.preparationIssues ?? [])],
    target = snapshot.target;
  if (!snapshot.rosterComplete)
    issues.push({
      code: "FULL_ROSTER_REQUIRED",
      message:
        "新员工分支只返回补录人员；需要之前完整普通快照作为 rosterBaseline，再复核完整名册",
    });
  const employees = source.employees
    .map((e) => {
      const explicit = employeeBindings[e.source.address];
      const candidates = explicit
        ? snapshot.roster.filter((r) => r.id === explicit)
        : e.id
          ? snapshot.roster.filter((r) => r.id === e.id)
          : snapshot.roster.filter((r) => r.name === e.name);
      if (candidates.length !== 1)
        issues.push({
          code: "EMPLOYEE_MATCH",
          source: e.source,
          id: e.id,
          name: e.name,
          candidates: candidates.map((c) => ({ id: c.id, name: c.name })),
        });
      const match = candidates.length === 1 ? candidates[0] : undefined;
      if (match && e.id && match.id !== e.id)
        issues.push({ code: "ID_CONFLICT", source: e.source });
      if (match && match.name !== e.name && !explicit)
        issues.push({ code: "NAME_CHANGED", source: e.source, system: match });
      const days = e.days
        .map<PlanDay>((d) => {
          const m = resolveSymbol(d.source.text, mapping, rules);
          if (!d.source.text || !m) {
            issues.push({
              code: "UNMAPPED_SYMBOL",
              symbol: d.source.text,
              source: d.source,
            });
            return { day: d.day, kind: "unresolved", source: d.source };
          }
          if (m.kind === "rest") {
            if (typeof m.label !== "string" || !m.label.trim())
              issues.push({ code: "REST_MEANING_REQUIRED", source: d.source });
            return {
              day: d.day,
              kind: "rest",
              label: m.label,
              source: d.source,
            };
          }
          const shift =
            m.kind === "shift" &&
            snapshot.shifts.find((s) => s.id === m.shiftId);
          if (!shift || !overtimeValid(m.preOt) || !overtimeValid(m.postOt))
            issues.push({
              code: "INVALID_SHIFT_MAPPING",
              symbol: d.source.text,
              mapping: m,
              source: d.source,
            });
          if (shift && snapshot.externalShiftName === shift.name)
            issues.push({
              code: "UNSUPPORTED_EXTERNAL_SHIFT",
              shiftId: shift.id,
              symbol: d.source.text,
              source: d.source,
              message: "外促支援还需要目标门店信息，当前计划格式不能只传空数组",
            });
          return {
            day: d.day,
            kind: "shift",
            shiftId: m.shiftId,
            preOt: m.preOt ?? 0,
            postOt: m.postOt ?? 0,
            source: d.source,
          };
        })
        .sort((a, b) => a.day - b.day);
      return {
        id: match?.id ?? "",
        name: match?.name ?? e.name,
        source: e.source,
        days,
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
  const inWork = employees
    .map((e) => e.id)
    .filter(Boolean)
    .sort();
  if (new Set(inWork).size !== inWork.length)
    issues.push({ code: "DUPLICATE_EMPLOYEE" });
  if (!employees.length) issues.push({ code: "EMPTY_EMPLOYEES" });
  const notInWork = snapshot.roster
    .map((r) => r.id)
    .filter((id) => !inWork.includes(id))
    .sort();
  const body = {
    schemaVersion: 1 as const,
    target,
    timezone: "Asia/Shanghai" as const,
    source,
    snapshot,
    mapping,
    overtimeRules: rules,
    employeeBindings,
    inWork,
    notInWork,
    employees,
    issues,
  };
  return { ...body, digest: planHash(body) };
}
export function preview(p: Plan) {
  return {
    digest: p.digest,
    target: p.target,
    timezone: p.timezone,
    file: {
      path: p.source.file,
      sha256: p.source.sha256,
      sheet: p.source.layout.sheet,
    },
    inWork: p.employees.map((e) => ({
      id: e.id,
      name: e.name,
      days: e.days.length,
      rest: e.days.filter((d) => d.kind === "rest").length,
      unresolved: e.days.filter((d) => d.kind === "unresolved").length,
      countsFinal: p.issues.length === 0,
    })),
    notInWork: p.snapshot.roster.filter((r) => p.notInWork.includes(r.id)),
    mapping: p.mapping,
    overtimeRules: p.overtimeRules,
    symbols: p.source.symbols,
    issues: p.issues,
  };
}
export async function buildPlan(
  input: {
    file: string;
    layout?: Layout;
    snapshot: Snapshot;
    mapping?: Record<string, Mapping>;
    overtimeRules?: OvertimeRule[];
    employeeBindings?: Record<string, string>;
    reuseProfile?: boolean;
  },
  data: DataStore,
) {
  const old = input.reuseProfile
    ? await data.profile(input.snapshot.target)
    : null;
  let mapping = input.mapping ?? old?.mapping ?? {};
  const rules = input.overtimeRules ?? old?.overtimeRules ?? [];
  const stale = old
    ? bindingChanges(
        old.snapshot,
        input.snapshot,
        old.employeeIds || [],
        // Older profiles indexed only shifts used in that month's cells. Check retained mappings too.
        [...new Set([...(old.shiftIds || []), ...mappedShiftIds(old.mapping)])],
      )
    : [];
  // A supplied mapping or binding is a new explicit resolution; silently reusing stale profile values is forbidden.
  const staleShifts = stale.filter((x) => x.kind === "shift").map((x) => x.id);
  if (!input.mapping)
    mapping = Object.fromEntries(
      Object.entries(mapping).filter(
        ([, m]: any) => m.kind === "rest" || !staleShifts.includes(m.shiftId),
      ),
    );
  const source = await extract(
    input.file,
    input.layout ?? old?.layout,
    input.snapshot.target.year,
    input.snapshot.target.month,
  );
  const employeeBindings = input.employeeBindings ?? {};
  if (!input.employeeBindings && old?.employeeAliases) {
    // Reuse identity, never a row number: employees can move to a different row next month.
    for (const employee of source.employees) {
      const aliases = old.employeeAliases.filter((alias: any) =>
        employee.id
          ? alias.sourceId === employee.id
          : alias.sourceName === employee.name,
      );
      if (
        aliases.length === 1 &&
        !stale.some(
          (change) =>
            change.kind === "employee" && change.id === aliases[0].staffId,
        )
      ) {
        employeeBindings[employee.source.address] = aliases[0].staffId;
      }
    }
  }
  const p = constructPlan(
    source,
    input.snapshot,
    mapping,
    rules,
    employeeBindings,
  );
  const staleEmployees = stale.filter(
    (x) =>
      x.kind === "employee" &&
      source.employees.some((e) => e.id === x.id || e.name === x.before?.name),
  );
  if (staleEmployees.length && !input.employeeBindings) {
    p.issues.push(
      ...staleEmployees.map((x) => ({ code: "STALE_EMPLOYEE_BINDING", ...x })),
    );
    const { digest, ...body } = p;
    p.digest = planHash(body);
  }
  return { plan: p, profileChanges: stale };
}
export async function validatePlan(p: Plan, now = new Date()) {
  // A matching hash is necessary but insufficient: re-read the file and independently derive business data.
  const issues: any[] = [];
  requireThat(p?.schemaVersion === 1, "PLAN_VERSION", "不支持的计划版本");
  const { digest, ...body } = p;
  if (planHash(body) !== digest) issues.push({ code: "DIGEST_MISMATCH" });
  for (const message of targetIssues(p.target, now))
    issues.push({ code: "TARGET", message });
  if (
    canonical(p.target) !== canonical(p.snapshot.target) ||
    p.timezone !== "Asia/Shanghai"
  )
    issues.push({ code: "TARGET_CHANGED" });
  const rebuilt = constructPlan(
    p.source,
    p.snapshot,
    p.mapping,
    p.overtimeRules,
    p.employeeBindings,
  );
  // Rebuild all business data; extra diagnostics may be conservative, never remove them.
  for (const key of ["employees", "inWork", "notInWork"] as const)
    if (canonical(p[key]) !== canonical(rebuilt[key]))
      issues.push({ code: "PLAN_CONTENT_CHANGED", field: key });
  issues.push(...p.issues, ...rebuilt.issues);
  try {
    if ((await fileHash(p.source.file)) !== p.source.sha256)
      issues.push({ code: "SOURCE_CHANGED" });
    else {
      const source = await extract(
        p.source.file,
        p.source.layout,
        p.target.year,
        p.target.month,
      );
      if (canonical(source) !== canonical(p.source))
        issues.push({ code: "EXTRACTION_CHANGED" });
    }
  } catch {
    issues.push({ code: "SOURCE_UNAVAILABLE" });
  }
  for (const e of p.employees)
    if (e.days.length !== daysIn(p.target.year, p.target.month))
      issues.push({ code: "DAY_COUNT", id: e.id });
  // Stored and freshly rebuilt diagnostics intentionally overlap; send each finding to the Agent once.
  return [
    ...new Map(issues.map((issue) => [canonical(issue), issue])).values(),
  ];
}
export async function saveProfile(p: Plan, data: DataStore) {
  const { writeJSON } = await import("./core.js");
  await writeJSON(data.profileFile(p.target), {
    schemaVersion: 1,
    target: {
      account: p.target.account,
      brand: p.target.brand,
      store: p.target.store,
    },
    layout: p.source.layout,
    mapping: p.mapping,
    overtimeRules: p.overtimeRules,
    employeeAliases: p.source.employees.map((employee) => ({
      sourceId: employee.id,
      sourceName: employee.name,
      staffId: p.employees.find(
        (e) => e.source.address === employee.source.address,
      )!.id,
    })),
    snapshot: p.snapshot,
    employeeIds: p.inWork,
    shiftIds: mappedShiftIds(p.mapping),
    confirmedDigest: p.digest,
  });
}
