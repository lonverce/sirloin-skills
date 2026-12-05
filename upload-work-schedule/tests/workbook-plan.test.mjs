import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DataStore,
  buildPlan,
  canonical,
  constructPlan,
  extract,
  hash,
  inspectWorkbook,
  preview,
  resolveSymbol,
  saveProfile,
  validatePlan,
  windowMonths,
} from "../scripts/library.mjs";
import {
  mapping,
  overtimeRules,
  snapshot,
  targetNow,
  workbook,
} from "../scripts/demo-support.mjs";

async function context(t, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "schedule 单元 "));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const w = await workbook(dir, options);
  return {
    dir,
    w,
    data: new DataStore(path.join(dir, "员工 数据")),
    snap: snapshot(options.target ?? targetNow()),
  };
}
test("canonical hash preserves string IDs, dates and key-order independence", () => {
  assert.equal(hash({ b: 2, a: "001" }), hash({ a: "001", b: 2 }));
  assert.notEqual(hash({ a: "001" }), hash({ a: 1 }));
  assert.equal(
    canonical(new Date("2026-12-05Z")),
    JSON.stringify("2026-12-05T00:00:00.000Z"),
  );
});

test("repeated discovery timestamps do not create a different confirmed business digest", async (t) => {
  const { w, snap, data } = await context(t);
  const first = await buildPlan(
    { ...w, snapshot: snap, mapping, overtimeRules },
    data,
  );
  const second = await buildPlan(
    {
      ...w,
      snapshot: { ...snap, discoveredAt: "2026-12-06T00:00:00Z" },
      mapping,
      overtimeRules,
    },
    data,
  );
  assert.equal(first.plan.digest, second.plan.digest);
});
test("Asia/Shanghai tomorrow month handles month/year boundaries and ignores frontend 23rd switch", () => {
  assert.deepEqual(windowMonths(new Date("2026-12-30T16:00:00Z")), [
    "2027-01",
    "2027-02",
  ]);
  assert.deepEqual(windowMonths(new Date("2026-12-23T00:00:00Z")), [
    "2026-12",
    "2027-01",
  ]);
  assert.deepEqual(windowMonths(new Date("2028-02-28T16:00:00Z")), [
    "2028-03",
    "2028-04",
  ]);
});
for (const variant of [false, true])
  test(`complete extraction and participation complement, variant=${variant}`, async (t) => {
    const { w, snap, data } = await context(t, { variant });
    const info = await inspectWorkbook(w.file);
    assert.equal(info.sheets.length, 2);
    assert.equal(info.sheets[1].mergedRanges.length, 1);
    const { plan } = await buildPlan(
      { ...w, snapshot: snap, mapping, overtimeRules },
      data,
    );
    assert.deepEqual(plan.issues, []);
    assert.deepEqual(plan.inWork, ["0001", "0002"]);
    assert.deepEqual(plan.notInWork, ["0003"]);
    assert.equal(plan.employees.length, 2);
    assert.equal(plan.employees[0].days[1].postOt, 2);
    assert.equal(plan.employees[0].days[0].kind, "rest");
    assert.deepEqual(await validatePlan(plan), []);
    const persisted = JSON.parse(JSON.stringify(plan));
    assert.deepEqual(await validatePlan(persisted), []);
  });
test("leap February has 29 days and validates explicit weekdays", async (t) => {
  const target = { ...targetNow(), year: 2028, month: 2 };
  const { w, snap, data } = await context(t, { target });
  const { plan } = await buildPlan(
    { ...w, snapshot: snap, mapping, overtimeRules },
    data,
  );
  assert.equal(plan.employees[0].days.length, 29);
  assert.deepEqual(plan.issues, []);
  assert.deepEqual(await validatePlan(plan, new Date("2028-02-01Z")), []);
});
const mutations = [
  [
    "blank schedule",
    "BLANK_SCHEDULE",
    (s, x) => (s.getCell(x.first, x.columns[2]).value = null),
  ],
  [
    "unknown symbol",
    "UNMAPPED_SYMBOL",
    (s, x) => (s.getCell(x.first, x.columns[2]).value = "培训"),
  ],
  [
    "missing formula cache",
    "FORMULA_WITHOUT_VALUE",
    (s, x) => (s.getCell(x.first, x.columns[2]).value = { formula: '"A"' }),
  ],
  [
    "wrong weekday",
    "WEEKDAY_MISMATCH",
    (s, x) => (s.getCell(x.dateRow + 1, x.columns[2]).value = "不详"),
  ],
  [
    "duplicate date",
    "CALENDAR_INCOMPLETE",
    (s, x) => (s.getCell(x.dateRow, x.columns[2]).value = 2),
  ],
  [
    "duplicate staff",
    "DUPLICATE_EMPLOYEE",
    (s, x) => {
      s.getCell(x.first + 1, x.idCol).value = "0001";
      s.getCell(x.first + 1, x.nameCol).value = "演示员工甲";
    },
  ],
  [
    "unmatched staff",
    "EMPLOYEE_MATCH",
    (s, x) => (s.getCell(x.first, x.idCol).value = "9999"),
  ],
  [
    "numeric staff ID",
    "NUMERIC_EMPLOYEE_ID",
    (s, x) => (s.getCell(x.first, x.idCol).value = 1),
  ],
  [
    "merged daily cells",
    "MERGED_DATA",
    (s, x) => s.mergeCells(x.first, x.columns[2], x.first, x.columns[3]),
  ],
];
for (const [name, code, change] of mutations)
  test(name + " blocks plan", async (t) => {
    const { w, snap, data } = await context(t, { change });
    const { plan } = await buildPlan(
      { ...w, snapshot: snap, mapping, overtimeRules },
      data,
    );
    assert.ok(
      plan.issues.some((i) => i.code === code),
      JSON.stringify(plan.issues),
    );
    assert.ok((await validatePlan(plan)).length);
    assert.equal(preview(plan).inWork[0].countsFinal, false);
    if (name === "unknown symbol")
      assert.equal(
        (await validatePlan(plan)).filter((i) => i.code === "UNMAPPED_SYMBOL")
          .length,
        1,
      );
  });
test("formula with cached value is retained without evaluation", async (t) => {
  const { w, snap, data } = await context(t, {
    change: (s, x) =>
      (s.getCell(x.first, x.columns[2]).value = {
        formula: '"A"',
        result: "A",
      }),
  });
  const { plan } = await buildPlan(
    { ...w, snapshot: snap, mapping, overtimeRules },
    data,
  );
  assert.deepEqual(plan.issues, []);
  assert.equal(plan.source.employees[0].days[2].source.raw.formula, '"A"');
});
test("layout omissions, .xls and ambiguous names require resolution", async (t) => {
  const { w, snap, data } = await context(t);
  await assert.rejects(() => extract(w.file, {}, 2026, 12), /sheet/);
  await assert.rejects(() => inspectWorkbook("file.xls"), /xlsx/);
  const layout = { ...w.layout, idColumn: undefined };
  snap.roster[1] = { ...snap.roster[1], name: snap.roster[0].name };
  const { plan } = await buildPlan(
    { ...w, layout, snapshot: snap, mapping, overtimeRules },
    data,
  );
  assert.ok(plan.issues.some((i) => i.code === "EMPLOYEE_MATCH"));
  // Restore shared fixture roster after the local mutation.
  snap.roster[1] = { ...snap.roster[1], name: "演示员工乙" };
});
test("automatic overtime needs explicit direction, half hour increments and valid limits", () => {
  assert.equal(resolveSymbol("A+2", mapping, []), undefined);
  assert.equal(
    resolveSymbol("A+2", mapping, [{ baseSymbol: "A", direction: "pre" }])
      .preOt,
    2,
  );
  for (const hours of ["0", "0.25", "8", "-1"])
    assert.equal(
      resolveSymbol("A+" + hours, mapping, overtimeRules),
      undefined,
    );
  assert.equal(resolveSymbol("A+7.5", mapping, overtimeRules).postOt, 7.5);
});
test("changing file, mapping, scope or day data invalidates old confirmation digest", async (t) => {
  const { w, snap, data } = await context(t);
  const { plan } = await buildPlan(
    { ...w, snapshot: snap, mapping, overtimeRules },
    data,
  );
  for (const edit of [
    (p) => (p.mapping.A.shiftId = "S02"),
    (p) => p.inWork.push("0003"),
    (p) => (p.employees[0].days[1].postOt = 7.5),
    (p) => (p.target.month = 1),
  ]) {
    const p = structuredClone(plan);
    edit(p);
    assert.ok(
      (await validatePlan(p)).some((i) => i.code === "DIGEST_MISMATCH"),
    );
  }
  await fs.appendFile(w.file, "changed");
  assert.ok(
    (await validatePlan(plan)).some((i) => i.code === "SOURCE_CHANGED"),
  );
});
test("confirmed profiles reuse mapping and flag only affected bindings", async (t) => {
  const { w, snap, data } = await context(t);
  const { plan } = await buildPlan(
    { ...w, snapshot: snap, mapping, overtimeRules },
    data,
  );
  await saveProfile(plan, data);
  const reused = await buildPlan(
    { file: w.file, snapshot: snap, reuseProfile: true },
    data,
  );
  assert.deepEqual(reused.plan.issues, []);
  const changed = structuredClone(snap);
  changed.shifts[0].startTime = "08:00";
  const stale = await buildPlan(
    { file: w.file, snapshot: changed, reuseProfile: true },
    data,
  );
  assert.deepEqual(
    stale.profileChanges.map((c) => c.id),
    ["S01"],
  );
  assert.ok(stale.plan.issues.some((i) => i.code === "UNMAPPED_SYMBOL"));
  assert.ok(stale.plan.mapping.OFF);
  assert.equal(stale.plan.mapping.A, undefined);
});
test("an incomplete additional roster cannot silently become a complete plan", async (t) => {
  const { w, snap, data } = await context(t);
  snap.rosterComplete = false;
  const { plan } = await buildPlan(
    { ...w, snapshot: snap, mapping, overtimeRules },
    data,
  );
  assert.ok(plan.issues.some((i) => i.code === "FULL_ROSTER_REQUIRED"));
});

for (const legacy of [false, true])
  test(`retained unused shift mappings are rechecked across profile saves (legacy=${legacy})`, async (t) => {
    const { w, snap, data } = await context(t);
    const allMappings = { ...mapping, B: { kind: "shift", shiftId: "S02" } };
    const { plan } = await buildPlan(
      { ...w, snapshot: snap, mapping: allMappings, overtimeRules },
      data,
    );
    await saveProfile(plan, data);
    const profile = await data.profile(snap.target);
    assert.deepEqual(profile.shiftIds, ["S01", "S02"]);
    if (legacy) {
      // Simulate an installed v1 profile that only indexed shifts appearing in its workbook.
      profile.shiftIds = ["S01"];
      await fs.writeFile(
        data.profileFile(snap.target),
        JSON.stringify(profile),
      );
    }
    const unchanged = await buildPlan(
      { file: w.file, snapshot: snap, reuseProfile: true },
      data,
    );
    assert.deepEqual(unchanged.profileChanges, []);
    assert.deepEqual(unchanged.plan.mapping.B, allMappings.B);
    const changed = structuredClone(snap);
    changed.shifts[1].startTime = "15:00";
    const stale = await buildPlan(
      { file: w.file, snapshot: changed, reuseProfile: true },
      data,
    );
    assert.deepEqual(
      stale.profileChanges.map((c) => c.id),
      ["S02"],
    );
    assert.equal(stale.plan.mapping.B, undefined);
    assert.deepEqual(stale.plan.mapping.A, mapping.A);
    // The unused stale symbol must not be saved against the new catalog and silently revived later.
    await saveProfile(stale.plan, data);
    const next = await buildPlan(
      { file: w.file, snapshot: changed, reuseProfile: true },
      data,
    );
    assert.equal(next.plan.mapping.B, undefined);
  });

test("date-valued headers survive plan JSON round-trip", async (t) => {
  const target = targetNow();
  const { w, snap, data } = await context(t, {
    target,
    change: (s, x) =>
      x.columns.forEach((column, index) => {
        s.getCell(x.dateRow, column).value = new Date(
          Date.UTC(target.year, target.month - 1, index + 1),
        );
      }),
  });
  const { plan } = await buildPlan(
    { ...w, snapshot: snap, mapping, overtimeRules },
    data,
  );
  assert.deepEqual(await validatePlan(JSON.parse(JSON.stringify(plan))), []);
});

test("confirmed employee alias reuses identity after rows move rather than reusing old row numbers", async (t) => {
  const { dir, w, snap, data } = await context(t, {
    change: (s, x) => (s.getCell(x.first, x.nameCol).value = "甲的别名"),
  });
  const layout = { ...w.layout, idColumn: undefined };
  const { plan } = await buildPlan(
    {
      ...w,
      layout,
      snapshot: snap,
      mapping,
      overtimeRules,
      employeeBindings: { A4: "0001" },
    },
    data,
  );
  assert.deepEqual(plan.issues, []);
  await saveProfile(plan, data);
  const moved = await workbook(dir, {
    variant: true,
    change: (s, x) => {
      s.getCell(x.first, x.nameCol).value = "演示员工乙";
      s.getCell(x.first + 1, x.nameCol).value = "甲的别名";
    },
  });
  const result = await buildPlan(
    {
      ...moved,
      layout: { ...moved.layout, idColumn: undefined },
      snapshot: snap,
      reuseProfile: true,
    },
    data,
  );
  assert.deepEqual(result.plan.issues, []);
  assert.equal(result.plan.employeeBindings.C7, "0001");
});
