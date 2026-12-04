import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import { createHash } from "node:crypto";
import {
  mockServer,
  mapping,
  overtimeRules,
  targetNow,
  workbook,
} from "../scripts/demo-support.mjs";
import { DataStore } from "../scripts/library.mjs";

const execute = promisify(execFile),
  root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
async function cli(entry, command, input, dataDir, cwd) {
  const file = path.join(
    cwd,
    `${command}-${Math.random().toString(16).slice(2)}.json`,
  );
  await fs.writeFile(file, JSON.stringify(input));
  try {
    const r = await execute(
      process.execPath,
      [entry, command, "--input", file, "--data-dir", dataDir],
      { cwd },
    );
    return { exit: 0, json: JSON.parse(r.stdout), stderr: r.stderr };
  } catch (e) {
    if (e.stdout)
      return { exit: e.code, json: JSON.parse(e.stdout), stderr: e.stderr };
    throw e;
  }
}
async function assertNoLinks(directory) {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    assert.ok(!entry.isSymbolicLink(), "release must not depend on symlinks");
    if (entry.isDirectory() && entry.name !== "node_modules")
      await assertNoLinks(path.join(directory, entry.name));
  }
}
test("release independently installs and runs CLI from a third directory with Chinese/spaces paths", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "Skill 独立验收 "));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await execute(process.execPath, [path.join(root, "scripts/package.mjs")], {
    cwd: root,
  });
  const release = path.resolve(root, "../dist/upload-work-schedule"),
    installed = path.join(dir, "Agent Skills", "upload-work-schedule");
  const zipped = unzipSync(
    await fs.readFile(
      path.resolve(root, "../dist/upload-work-schedule-1.0.0.zip"),
    ),
  );
  const manifest = JSON.parse(
    Buffer.from(zipped["upload-work-schedule/manifest.json"]).toString("utf8"),
  );
  for (const [file, digest] of Object.entries(manifest.sha256)) {
    assert.equal(
      createHash("sha256")
        .update(zipped["upload-work-schedule/" + file])
        .digest("hex"),
      digest,
    );
  }
  await assertNoLinks(release);
  await fs.cp(release, installed, { recursive: true });
  // Node resolves dependencies from this copied package, not the original repository.
  await execute("npm", ["ci", "--omit=dev", "--ignore-scripts"], {
    cwd: installed,
    timeout: 120000,
    maxBuffer: 2e6,
  });
  assert.equal(
    await fs.access(path.join(installed, "node_modules/typescript")).then(
      () => true,
      () => false,
    ),
    false,
  );
  const script = path.join(installed, "scripts/cli.mjs"),
    data = path.join(dir, "员工 数据"),
    w = await workbook(dir),
    server = await mockServer();
  t.after(() => server.close());
  const doctor = await execute(
    process.execPath,
    [script, "doctor", "--data-dir", data],
    { cwd: dir },
  );
  assert.equal(JSON.parse(doctor.stdout).status, "ready");
  const analysis = await cli(
    script,
    "inspect-workbook",
    { file: w.file },
    data,
    dir,
  );
  assert.equal(analysis.exit, 2);
  assert.equal(analysis.json.status, "needs-input");
  assert.equal(analysis.stderr, "");
  const discovered = await cli(
    script,
    "discover-store",
    { target: targetNow(), mockUrl: server.url },
    data,
    dir,
  );
  assert.equal(discovered.exit, 0);
  const built = await cli(
    script,
    "build-plan",
    {
      ...w,
      snapshot: discovered.json.result.snapshotFile,
      mapping,
      overtimeRules,
    },
    data,
    dir,
  );
  assert.equal(built.exit, 0);
  const { runId, preview } = built.json.result;
  const invalid = await cli(script, "commit-plan", { runId }, data, dir);
  assert.equal(invalid.exit, 3);
  assert.equal(invalid.json.error.code, "CONFIRMATION_REQUIRED");
  const committed = await cli(
    script,
    "commit-plan",
    {
      runId,
      confirmation: { confirmed: true, digest: preview.digest },
      mockUrl: server.url,
    },
    data,
    dir,
  );
  assert.equal(committed.exit, 0);
  assert.equal(committed.json.status, "succeeded");
  assert.ok(!JSON.stringify(committed.json).includes("BAData"));
  assert.equal(
    committed.json.result.commits[0].verification.unverifiedCount > 0,
    true,
  );
  // Updating only program assets preserves the independent employee data, including profiles/receipts.
  await fs.cp(release, installed, { recursive: true, force: true });
  const show = await cli(script, "show-run", { runId }, data, dir);
  assert.equal(show.json.status, "succeeded");
  const reused = await cli(
    script,
    "build-plan",
    {
      file: w.file,
      snapshot: discovered.json.result.snapshotFile,
      reuseProfile: true,
    },
    data,
    dir,
  );
  assert.equal(reused.exit, 0);
  const source = await fs.readFile(script, "utf8");
  assert.ok(!source.includes("/Users/"));
  assert.ok(!source.includes("sirloin-ui"));
  assert.ok(!source.includes("../sirloin"));
  assert.equal(server.events.filter((e) => e.step.includes("step7")).length, 1);
});
test("scope lock works across actual processes sharing one employee data directory", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "Skill 并发 "));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const server = await mockServer();
  t.after(() => server.close());
  const data = new DataStore(path.join(dir, "data"));
  await data.withLock(targetNow(), async () => {
    const result = await cli(
      path.join(root, "scripts/cli.mjs"),
      "discover-store",
      { target: targetNow(), mockUrl: server.url },
      data.root,
      dir,
    );
    assert.equal(result.exit, 3);
    assert.equal(result.json.error.code, "SCOPE_BUSY");
    assert.equal(server.events.length, 0);
  });
});
