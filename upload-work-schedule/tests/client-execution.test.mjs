import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildPlan,
  Client,
  commitPlan,
  DataStore,
  discover,
  readExecution,
  writeJSON,
} from "../scripts/library.mjs";
import {
  mapping,
  mockServer,
  overtimeRules,
  roster,
  snapshot,
  targetNow,
  workbook,
} from "../scripts/demo-support.mjs";

// Tests cannot access the real upstream, even when an option is accidentally omitted.
const realFetch = globalThis.fetch;
globalThis.fetch = (url, ...args) => {
  assert.equal(
    new URL(url).hostname,
    "127.0.0.1",
    "test traffic must stay on loopback",
  );
  return realFetch(url, ...args);
};
async function context(t, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "schedule 接口 "));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const server = await mockServer(options);
  t.after(() => server.close());
  const data = new DataStore(path.join(dir, "data")),
    target = targetNow(),
    w = await workbook(dir);
  const baseline = {
    ...snapshot(target, server.url),
    roster: roster.filter((r) => !(options.newIds ?? ["0001"]).includes(r.id)),
  };
  const d = await discover(target, data, {
    mockUrl: server.url,
    ...(options.additional ? { rosterBaseline: baseline } : {}),
  });
  const { plan } = await buildPlan(
      { ...w, snapshot: d.snapshot, mapping, overtimeRules },
      data,
    ),
    runId = await data.newRun(plan);
  assert.deepEqual(plan.issues, []);
  return {
    dir,
    server,
    data,
    target,
    plan,
    runId,
    confirm: { confirmed: true, digest: plan.digest },
  };
}
for (const additional of [false, true])
  test(`discovery is repeatable, cookie-aware and never calls step7 (additional=${additional})`, async (t) => {
    const { server, target, data } = await context(t, { additional });
    await discover(target, data, { mockUrl: server.url });
    assert.equal(
      server.events.filter((e) => e.step.includes("step7")).length,
      0,
    );
    assert.ok(
      server.events
        .filter((e) => e.step !== "step1_Commit")
        .every((e) => e.cookiePresent),
    );
    if (additional)
      assert.equal(
        server.events.filter((e) => e.step === "AddStep2_Commit").length,
        2,
      );
    else
      assert.equal(
        server.events.filter((e) => e.step === "step6_Commit").length,
        2,
      );
  });
for (const additional of [false, true])
  test(`complete upload records exact scope, overtime/rest and no duplicate replay (additional=${additional})`, async (t) => {
    const { server, plan, runId, confirm, data } = await context(t, {
      additional,
    });
    const output = await commitPlan(plan, runId, confirm, data, {
      mockUrl: server.url,
    });
    assert.equal(output.status, "succeeded", JSON.stringify(output.error));
    const commits = server.events.filter(
      (e) => e.step === "step7_CommitWorkShift",
    );
    assert.deepEqual(
      commits.map((c) => c.body.sType),
      additional ? ["2", "1"] : ["1"],
    );
    const normal = commits.at(-1).body;
    assert.equal(normal.employees, "0001,0002");
    assert.deepEqual(Object.keys(JSON.parse(normal.step7Data)), [
      "0001",
      "0002",
    ]);
    assert.match(JSON.parse(normal.step7Data)["0001"], /^2,S01,0\.0,2\.0\|/);
    assert.ok(!JSON.parse(normal.step7Data)["0001"].startsWith("1,"));
    const selection = JSON.parse(
      server.events.filter((e) => e.step === "step3_Commit").at(-1).body
        .step3Data,
    );
    assert.deepEqual(selection, { InWork: "0001,0002", NotInWork: "0003" });
    assert.equal(output.commits.at(-1).verification.saveCount, 5);
    assert.equal(output.commits.at(-1).verification.status, "incomplete");
    const repeated = await commitPlan(plan, runId, confirm, data, {
      mockUrl: server.url,
    });
    assert.equal(repeated.reused, true);
    assert.equal(
      server.events.filter((e) => e.step.includes("step7")).length,
      commits.length,
    );
    const record = await fs.readFile(
      path.join(data.root, "executions", plan.digest + ".json"),
      "utf8",
    );
    assert.ok(!record.includes("sid="));
    assert.ok(!record.includes("Cookie"));
  });
test("missing or stale confirmation cannot produce a formal write", async (t) => {
  const { server, plan, runId, data } = await context(t);
  for (const c of [
    undefined,
    { confirmed: false, digest: plan.digest },
    { confirmed: true, digest: "old" },
  ])
    await assert.rejects(
      () => commitPlan(plan, runId, c, data, { mockUrl: server.url }),
      /确认/,
    );
  assert.equal(server.events.filter((e) => e.step.includes("step7")).length, 0);
});
for (const failure of ["htmlAt", "redirectAt", "malformedAt", "failAt"])
  test(`rejects ${failure} instead of HTTP-200 success`, async (t) => {
    const server = await mockServer({ [failure]: "step2_Commit" });
    t.after(() => server.close());
    const c = new Client(targetNow(), { mockUrl: server.url });
    await c.login();
    await assert.rejects(() => c.arrange());
  });
test("mock transport cannot point at a public host or become a production plan", async (t) => {
  assert.throws(
    () => new Client(targetNow(), { mockUrl: "http://example.com:9999" }),
    /mockUrl/,
  );
  const { plan, runId, confirm, data } = await context(t);
  await assert.rejects(() => commitPlan(plan, runId, confirm, data), /端点/);
});
test("concurrent discovery/upload same scope is rejected before cache interleaving", async (t) => {
  const { server, data, target, plan, runId, confirm } = await context(t);
  await data.withLock(target, async () => {
    await assert.rejects(
      () => discover(target, data, { mockUrl: server.url }),
      /本机任务/,
    );
    await assert.rejects(
      () => commitPlan(plan, runId, confirm, data, { mockUrl: server.url }),
      /本机任务/,
    );
  });
});
test("new employee absent from plan stops without expanding scope", async (t) => {
  const { server, data, target, plan, runId, confirm } = await context(t, {
    additional: true,
    newIds: ["0003"],
  });
  const result = await commitPlan(plan, runId, confirm, data, {
    mockUrl: server.url,
  });
  assert.equal(result.status, "failed");
  assert.equal(result.error.code, "MISSING_ADDITIONAL_EMPLOYEE");
  assert.equal(server.events.filter((e) => e.step.includes("step7")).length, 0);
});
test("new employee acknowledgement followed by normal failure is partial, never replayed", async (t) => {
  const { server, data, plan, runId, confirm } = await context(t, {
    additional: true,
    failAfterAdditional: true,
  });
  const result = await commitPlan(plan, runId, confirm, data, {
    mockUrl: server.url,
  });
  assert.equal(result.status, "partial-success");
  assert.equal(result.commits[0].sType, "2");
  assert.equal(result.commits[0].state, "acknowledged");
  await commitPlan(plan, runId, confirm, data, { mockUrl: server.url });
  assert.equal(server.events.filter((e) => e.step.includes("step7")).length, 1);
});
test("timeout after final request is result-unknown and cannot retry", async (t) => {
  const { server, data, plan, runId, confirm } = await context(t, {
    timeoutCommit: true,
  });
  const result = await commitPlan(plan, runId, confirm, data, {
    mockUrl: server.url,
    timeoutMs: 100,
  });
  assert.equal(result.status, "result-unknown");
  assert.equal(result.commits[0].state, "pending");
  const repeat = await commitPlan(plan, runId, confirm, data, {
    mockUrl: server.url,
  });
  assert.equal(repeat.status, "result-unknown");
  assert.equal(server.events.filter((e) => e.step.includes("step7")).length, 1);
});
test("persisted pending intent from a killed process is unknown without sending HTTP", async (t) => {
  const { server, data, plan, runId, confirm } = await context(t);
  await writeJSON(path.join(data.root, "executions", plan.digest + ".json"), {
    schemaVersion: 1,
    digest: plan.digest,
    runId,
    status: "submitting",
    commits: [{ sType: "1", employees: plan.inWork, state: "pending" }],
  });
  assert.equal(
    (await readExecution(data, plan.digest)).status,
    "result-unknown",
  );
  assert.equal(
    (await commitPlan(plan, runId, confirm, data, { mockUrl: server.url }))
      .status,
    "result-unknown",
  );
  assert.equal(server.events.filter((e) => e.step.includes("step7")).length, 0);
});
test("acknowledged mismatching result remains recorded and is not retried", async (t) => {
  const { server, data, plan, runId, confirm } = await context(t, {
    mismatch: true,
  });
  const r = await commitPlan(plan, runId, confirm, data, {
    mockUrl: server.url,
  });
  assert.equal(r.status, "partial-success");
  assert.equal(r.commits[0].verification.status, "mismatch");
  await commitPlan(plan, runId, confirm, data, { mockUrl: server.url });
  assert.equal(server.events.filter((e) => e.step.includes("step7")).length, 1);
});
test("missing verification fields are reported as unverified, SaveCount is preserved", async (t) => {
  const { server, data, plan, runId, confirm } = await context(t, {
    omitVerification: true,
  });
  const r = await commitPlan(plan, runId, confirm, data, {
    mockUrl: server.url,
  });
  assert.equal(r.status, "succeeded");
  assert.equal(r.commits[0].verification.status, "incomplete");
  assert.equal(r.commits[0].verification.checked, 0);
  assert.equal(r.commits[0].verification.saveCount, 5);
});
test("changed shift bindings stop before final endpoint", async (t) => {
  const { server, data, plan, runId, confirm } = await context(t);
  const changed = structuredClone(plan);
  changed.snapshot.shifts[0].startTime = "08:00";
  // Build a legitimately rehashed plan against the modified catalog; execution still rechecks current upstream.
  const { buildPlan } = await import("../scripts/library.mjs");
  const { plan: p } = await buildPlan(
    {
      file: plan.source.file,
      layout: plan.source.layout,
      snapshot: changed.snapshot,
      mapping,
      overtimeRules,
    },
    data,
  );
  const result = await commitPlan(
    p,
    runId,
    { confirmed: true, digest: p.digest },
    data,
    { mockUrl: server.url },
  );
  assert.equal(result.status, "failed");
  assert.equal(result.error.code, "BINDINGS_CHANGED");
  assert.equal(server.events.filter((e) => e.step.includes("step7")).length, 0);
});

test("successful historical receipt is reused after source removal without another formal request", async (t) => {
  const { server, data, plan, runId, confirm } = await context(t);
  assert.equal(
    (await commitPlan(plan, runId, confirm, data, { mockUrl: server.url }))
      .status,
    "succeeded",
  );
  await fs.unlink(plan.source.file);
  const existing = await commitPlan(plan, runId, confirm, data, {
    mockUrl: server.url,
  });
  assert.equal(existing.status, "succeeded");
  assert.equal(existing.reused, true);
  assert.equal(server.events.filter((e) => e.step.includes("step7")).length, 1);
});

test("legacy year-bearing promotion calendar is also accepted", async (t) => {
  const { server, plan } = await context(t, { promotionYear: true });
  assert.deepEqual(plan.issues, []);
  assert.equal(server.events.filter((e) => e.step.includes("step7")).length, 0);
});

test("selected promotion days block discovery before overwriting temporary promotion selection", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "Skill 促销 "));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const server = await mockServer({ promotion: true });
  t.after(() => server.close());
  await assert.rejects(
    () => discover(targetNow(), new DataStore(dir), { mockUrl: server.url }),
    /促销日/,
  );
  assert.equal(
    server.events.filter(
      (e) => e.step === "step4_Commit" || e.step.includes("step7"),
    ).length,
    0,
  );
});

test("scheduled maintenance redirect has its own diagnostic instead of expired-login advice", async (t) => {
  const server = await mockServer({ maintenanceAt: "step2_Commit" });
  t.after(() => server.close());
  const client = new Client(targetNow(), { mockUrl: server.url });
  await client.login();
  await assert.rejects(
    () => client.arrange(),
    (error) => error.code === "UPSTREAM_MAINTENANCE",
  );
});

for (const scenario of ["leave", "external", "audit"])
  test(`new upstream ${scenario} constraints stop before any formal write`, async (t) => {
    const options = {};
    const { server, data, plan, runId, confirm } = await context(t, options);
    if (scenario === "leave")
      options.preExtra = {
        arrLeaves: { "0001": ["2"] },
        arrLeaveWFName: { "0001": { 2: "合成特殊假别" } },
      };
    if (scenario === "external")
      options.assignments = JSON.stringify([{ day: 2, store: "OTHER" }]);
    if (scenario === "audit")
      options.preExtra = { objAuditStatus: { "0001": "pending" } };
    const result = await commitPlan(plan, runId, confirm, data, {
      mockUrl: server.url,
    });
    assert.equal(result.status, "failed");
    assert.equal(result.error.code, "UNSUPPORTED_PREPARATION_STATE");
    assert.ok(result.error.details.length);
    assert.equal(
      server.events.filter((e) => e.step.includes("step7")).length,
      0,
    );
  });

test("mapping an upstream-designated external shift requires destination-store information", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "Skill 外促 "));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const server = await mockServer({ externalShiftName: "日班" });
  t.after(() => server.close());
  const data = new DataStore(path.join(dir, "data")),
    w = await workbook(dir);
  const result = await discover(targetNow(), data, { mockUrl: server.url });
  const { plan } = await buildPlan(
    { ...w, snapshot: result.snapshot, mapping, overtimeRules },
    data,
  );
  assert.ok(plan.issues.some((i) => i.code === "UNSUPPORTED_EXTERNAL_SHIFT"));
  const runId = await data.newRun(plan);
  await assert.rejects(
    () =>
      commitPlan(plan, runId, { confirmed: true, digest: plan.digest }, data, {
        mockUrl: server.url,
      }),
    /校验/,
  );
  assert.equal(server.events.filter((e) => e.step.includes("step7")).length, 0);
});

test("untouched next-month external-assignment empty string is treated as empty, not a protocol failure", async (t) => {
  const { server, data, plan, runId, confirm } = await context(t, {
    assignments: "",
  });
  assert.deepEqual(plan.issues, []);
  const result = await commitPlan(plan, runId, confirm, data, {
    mockUrl: server.url,
  });
  assert.equal(result.status, "succeeded");
});

for (const step of ["step1_Commit", "step6_Commit"])
  test(`explicit preparation retry recovers ${step} failure and preserves its history`, async (t) => {
    const options = {};
    const { server, data, plan, runId, confirm } = await context(t, options);
    options.failAt = step;
    const first = await commitPlan(plan, runId, confirm, data, {
      mockUrl: server.url,
    });
    assert.equal(first.status, "failed");
    assert.deepEqual(first.commits, []);
    delete options.failAt;
    const requestCount = server.events.length;
    const unchanged = await commitPlan(plan, runId, confirm, data, {
      mockUrl: server.url,
    });
    assert.equal(unchanged.reused, true);
    assert.equal(server.events.length, requestCount);
    await assert.rejects(
      () =>
        commitPlan(plan, runId, { confirmed: true, digest: "stale" }, data, {
          mockUrl: server.url,
          retryPreparation: true,
        }),
      /确认/,
    );
    assert.equal(server.events.length, requestCount);
    const recovered = await commitPlan(plan, runId, confirm, data, {
      mockUrl: server.url,
      retryPreparation: true,
    });
    assert.equal(recovered.status, "succeeded");
    assert.equal(recovered.preparationFailures.length, 1);
    assert.deepEqual(recovered.preparationFailures[0], {
      runId,
      status: first.status,
      error: first.error,
      updatedAt: first.updatedAt,
    });
    assert.equal(
      server.events.filter((e) => e.step.includes("step7")).length,
      1,
    );
    assert.deepEqual(
      (await readExecution(data, plan.digest)).preparationFailures,
      recovered.preparationFailures,
    );
  });

for (const scenario of ["success", "rejected", "unknown", "partial"])
  test(`preparation retry cannot replay ${scenario} formal execution`, async (t) => {
    const options =
      scenario === "rejected"
        ? { businessCommitError: true }
        : scenario === "unknown"
          ? { timeoutCommit: true }
          : scenario === "partial"
            ? { additional: true, failAfterAdditional: true }
            : {};
    const { server, data, plan, runId, confirm } = await context(t, options);
    const result = await commitPlan(plan, runId, confirm, data, {
      mockUrl: server.url,
      ...(scenario === "unknown" ? { timeoutMs: 100 } : {}),
    });
    assert.ok(result.commits.length > 0);
    assert.equal(
      result.status,
      {
        success: "succeeded",
        rejected: "failed",
        unknown: "result-unknown",
        partial: "partial-success",
      }[scenario],
    );
    const requestCount = server.events.length;
    await assert.rejects(
      () =>
        commitPlan(plan, runId, confirm, data, {
          mockUrl: server.url,
          retryPreparation: true,
        }),
      (error) => error.code === "PREPARATION_RETRY_NOT_ALLOWED",
    );
    assert.equal(server.events.length, requestCount);
    assert.deepEqual(await readExecution(data, plan.digest), result);
  });

test("preparation retry revalidates the source before replacing the old failure", async (t) => {
  const options = {};
  const { server, data, plan, runId, confirm } = await context(t, options);
  options.failAt = "step1_Commit";
  const failed = await commitPlan(plan, runId, confirm, data, {
    mockUrl: server.url,
  });
  delete options.failAt;
  await fs.appendFile(plan.source.file, "changed");
  const requestCount = server.events.length;
  await assert.rejects(
    () =>
      commitPlan(plan, runId, confirm, data, {
        mockUrl: server.url,
        retryPreparation: true,
      }),
    (error) => error.code === "PLAN_INVALID",
  );
  assert.equal(server.events.length, requestCount);
  assert.deepEqual(await readExecution(data, plan.digest), failed);
});

test("discovery handles all employees previously excluded without expanding formal scope", async (t) => {
  const { server, data, plan, runId, confirm } = await context(t, {
    roster: roster.map((r) => ({ ...r, notInWork: true })),
  });
  const discoveryScope = JSON.parse(
    server.events.find((e) => e.step === "step3_Commit").body.step3Data,
  );
  assert.deepEqual(discoveryScope, { InWork: "0001,0002,0003", NotInWork: "" });
  assert.equal(server.events.filter((e) => e.step.includes("step7")).length, 0);
  await assert.rejects(
    () => commitPlan(plan, runId, undefined, data, { mockUrl: server.url }),
    /确认/,
  );
  const result = await commitPlan(plan, runId, confirm, data, {
    mockUrl: server.url,
  });
  assert.equal(result.status, "succeeded");
  const formalScope = JSON.parse(
    server.events.filter((e) => e.step === "step3_Commit").at(-1).body
      .step3Data,
  );
  assert.deepEqual(formalScope, { InWork: "0001,0002", NotInWork: "0003" });
  assert.equal(
    server.events.find((e) => e.step.includes("step7")).body.employees,
    "0001,0002",
  );
});
