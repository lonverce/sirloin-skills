import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

/** Shared JSON contracts and filesystem primitives; no upstream HTTP state is persisted here. */
export const VERSION = 1;
export type Status =
  | "ready"
  | "needs-input"
  | "blocked"
  | "submitting"
  | "succeeded"
  | "failed"
  | "partial-success"
  | "result-unknown";
export const exits: Record<Status, number> = {
  ready: 0,
  "needs-input": 2,
  blocked: 3,
  submitting: 4,
  succeeded: 0,
  failed: 5,
  "partial-success": 6,
  "result-unknown": 7,
};
export class Problem extends Error {
  constructor(
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}
export function requireThat(
  ok: unknown,
  code: string,
  message: string,
  details?: unknown,
): asserts ok {
  if (!ok) throw new Problem(code, message, details);
}
export function canonical(value: any): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  return (
    "{" +
    Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort()
      .map((k) => JSON.stringify(k) + ":" + canonical(value[k]))
      .join(",") +
    "}"
  );
}
export const hash = (value: any) =>
  createHash("sha256").update(canonical(value)).digest("hex");
export const fileHash = async (file: string) =>
  createHash("sha256")
    .update(await fs.readFile(file))
    .digest("hex");
export async function readJSON(file: string) {
  return JSON.parse(await fs.readFile(file, "utf8"));
}
export async function writeJSON(file: string, value: unknown) {
  // Write + fsync + rename ensures readers see a complete record, especially a commit intent.
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + "." + randomUUID() + ".tmp";
  const handle = await fs.open(tmp, "wx", 0o600);
  try {
    await handle.writeFile(JSON.stringify(value, null, 2) + "\n");
    await handle.sync();
  } finally {
    await handle.close();
  }
  await fs.rename(tmp, file);
  // Persist the rename on filesystems that support directory fsync (Windows may not).
  let directory;
  try {
    directory = await fs.open(path.dirname(file), "r");
    await directory.sync();
  } catch (e: any) {
    if (!["EINVAL", "EPERM", "EISDIR", "ENOTSUP"].includes(e.code)) throw e;
  } finally {
    await directory?.close();
  }
}
export interface Target {
  account: string;
  brand: string;
  store: string;
  year: number;
  month: number;
}
export interface Employee {
  id: string;
  name: string;
  notInWork?: boolean;
}
export interface Shift {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  share?: string;
}
export interface Snapshot {
  schemaVersion: 1;
  endpoint: string;
  target: Target;
  roster: Employee[];
  rosterComplete: boolean;
  shifts: Shift[];
  branch: "normal" | "additional";
  calendar: unknown;
  discoveredAt: string;
  preparationIssues?: { code: string; employee?: string; field?: string }[];
  externalShiftName?: string;
}
export const daysIn = (y: number, m: number) =>
  new Date(Date.UTC(y, m, 0)).getUTCDate();
export function windowMonths(now = new Date()) {
  // Business rule inherited from the backend: tomorrow's month and the next month in China.
  // This intentionally does not copy the UI's independent "switch on the 23rd" behavior.
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (key: string) => Number(parts.find((p) => p.type === key)!.value);
  const tomorrow = new Date(
    Date.UTC(get("year"), get("month") - 1, get("day") + 1),
  );
  return [0, 1].map((n) => {
    const d = new Date(
      Date.UTC(tomorrow.getUTCFullYear(), tomorrow.getUTCMonth() + n, 1),
    );
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}
export function targetIssues(t: Target, now = new Date()): string[] {
  const issues: string[] = [];
  if (
    !t ||
    ![t.account, t.brand, t.store].every(
      (s) => typeof s === "string" && s.trim() && !/[,|\r\n]/.test(s),
    )
  )
    issues.push("账号、品牌、门店必须是非空字符串，不能含协议分隔符");
  if (
    !Number.isInteger(t?.year) ||
    t.year < 2025 ||
    t.year > 2084 ||
    !Number.isInteger(t?.month) ||
    t.month < 1 ||
    t.month > 12
  )
    issues.push("无效公历年月（支持 2025–2084）");
  else if (
    !windowMonths(now).includes(`${t.year}-${String(t.month).padStart(2, "0")}`)
  )
    issues.push(`月份超出允许窗口 ${windowMonths(now).join(", ")}`);
  return issues;
}
export function scope(t: Target) {
  // Brand is deliberately excluded: identical account/store/month cache flows must not overlap.
  return hash({
    account: t.account,
    store: t.store,
    year: t.year,
    month: t.month,
  });
}
export function assertSnapshot(s: Snapshot) {
  requireThat(
    s?.schemaVersion === 1 &&
      Array.isArray(s.roster) &&
      Array.isArray(s.shifts),
    "SNAPSHOT_SCHEMA",
    "快照版本或结构无效",
  );
  for (const list of [s.roster, s.shifts]) {
    requireThat(
      list.every(
        (x) =>
          typeof x.id === "string" &&
          x.id &&
          !/[,|]/.test(x.id) &&
          typeof x.name === "string",
      ),
      "CATALOG_SCHEMA",
      "目录标识必须是原始字符串",
    );
    requireThat(
      new Set(list.map((x) => x.id)).size === list.length,
      "DUPLICATE_ID",
      "系统目录存在重复 ID",
    );
  }
  requireThat(
    s.shifts.every(
      (x) => typeof x.startTime === "string" && typeof x.endTime === "string",
    ),
    "SHIFT_SCHEMA",
    "班次缺少时间",
  );
}
export class DataStore {
  // Employee data lives outside the installed Skill so replacing the program preserves history.
  root: string;
  constructor(root?: string) {
    this.root = path.resolve(
      root ||
        process.env.SIRLOIN_SCHEDULE_DATA_DIR ||
        path.join(homedir(), ".sirloin-schedule"),
    );
  }
  runFile(id: string, name: string) {
    requireThat(/^[a-zA-Z0-9-]+$/.test(id), "RUN_ID", "无效运行编号");
    return path.join(this.root, "runs", id, name + ".json");
  }
  async newRun(data: unknown) {
    const id = randomUUID();
    await writeJSON(this.runFile(id, "plan"), data);
    return id;
  }
  profileFile(t: Target) {
    return path.join(
      this.root,
      "profiles",
      hash({
        account: t.account,
        brand: t.brand,
        store: t.store,
        schemaVersion: 1,
      }) + ".json",
    );
  }
  async profile(t: Target) {
    try {
      const p = await readJSON(this.profileFile(t));
      requireThat(
        p.schemaVersion === 1,
        "PROFILE_VERSION",
        "不支持的 profile 版本",
      );
      return p;
    } catch (e: any) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
  }
  async withLock<T>(t: Target, fn: () => Promise<T>): Promise<T> {
    const lock = path.join(this.root, "locks", scope(t) + ".lock");
    await fs.mkdir(path.dirname(lock), { recursive: true, mode: 0o700 });
    let handle;
    try {
      handle = await fs.open(lock, "wx", 0o600);
    } catch (e: any) {
      if (e.code === "EEXIST")
        throw new Problem(
          "SCOPE_BUSY",
          "同一账号/门店/月份有本机任务或遗留锁；先检查 show-run 和进程，勿盲目清锁",
        );
      throw e;
    }
    try {
      await handle.writeFile(
        JSON.stringify({
          pid: process.pid,
          startedAt: new Date().toISOString(),
        }),
      );
      await handle.sync();
      return await fn();
    } finally {
      await handle.close();
      await fs.unlink(lock);
    }
  }
}
export function bindingChanges(
  previous: Snapshot,
  current: Snapshot,
  ids: string[],
  shiftIds: string[],
) {
  const changed: any[] = [];
  for (const [kind, oldList, newList, selected] of [
    ["employee", previous.roster, current.roster, ids],
    ["shift", previous.shifts, current.shifts, shiftIds],
  ] as const) {
    for (const id of selected) {
      const a = oldList.find((x) => x.id === id),
        b = newList.find((x) => x.id === id);
      const fields =
        kind === "employee"
          ? ["id", "name"]
          : ["id", "name", "startTime", "endTime", "share"];
      if (!a || !b || fields.some((f) => (a as any)[f] !== (b as any)[f]))
        changed.push({ kind, id, before: a, after: b ?? null });
    }
  }
  return changed;
}
