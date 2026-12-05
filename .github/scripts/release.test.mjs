import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { publishRelease } from "./publish-oss.mjs";
import {
  compareVersions,
  releaseVersion,
  verifyReleaseVersion,
} from "./release-version.mjs";

const bucket = "skill-test-bucket";
const commit = "a".repeat(40);
const base = "skills/upload-work-schedule";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const missing = () =>
  Object.assign(new Error("OSS request failed"), { stderr: "NoSuchKey" });

async function context(t) {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "skill-release-test-"),
  );
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const objects = new Map();
  const events = [];
  const options = {};
  const run = async (args) => {
    events.push(args);
    if (options.fail?.(args))
      throw Object.assign(new Error("Synthetic failure"), {
        stderr: "AccessDenied",
      });
    if (args[0] === "cp") {
      const key = args[2].slice(`oss://${bucket}/`.length);
      const bytes = objects.get(key);
      if (!bytes) throw missing();
      await fs.writeFile(args[3], bytes);
      return;
    }
    assert.equal(args[0], "api");
    const field = (name) => args[args.indexOf(name) + 1];
    assert.equal(field("--bucket"), bucket);
    const key = field("--key");
    assert.ok(key.startsWith(`${base}/`));
    assert.equal(args[1], "put-object");
    if (objects.has(key) && args.includes("--forbid-overwrite=true"))
      throw Object.assign(new Error("Already exists"), {
        stderr: "FileAlreadyExists",
      });
    objects.set(
      key,
      await fs.readFile(field("--body").slice("file://".length)),
    );
  };
  const publish = async (
    version,
    bytes = Buffer.from(`synthetic zip ${version}`),
  ) => {
    const archive = `upload-work-schedule-${version}.zip`;
    await fs.writeFile(path.join(directory, archive), bytes);
    await fs.writeFile(
      path.join(directory, "SHA256SUMS"),
      `${hash(bytes)}  ${archive}\n`,
    );
    return publishRelease({
      directory,
      tag: `v${version}`,
      commit,
      bucket,
      run,
    });
  };
  return { directory, objects, events, options, publish };
}

test("release versions accept only stable tags and compare numerically", () => {
  assert.equal(releaseVersion("v1.2.3"), "1.2.3");
  for (const invalid of [
    "1.2.3",
    "v1.2.3-beta.1",
    "v01.2.3",
    "refs/heads/main",
    "v1.2.3/../x",
  ])
    assert.throws(() => releaseVersion(invalid));
  assert.equal(compareVersions("1.10.0", "1.9.9"), 1);
  assert.equal(compareVersions("2.0.0", "1.99.99"), 1);
  assert.equal(compareVersions("1.2.3", "1.2.3"), 0);
});

test("release tag must match package, lock and release manifest", async (t) => {
  const { directory } = await context(t);
  await fs.mkdir(path.join(directory, "upload-work-schedule"));
  const write = (file, value) =>
    fs.writeFile(path.join(directory, file), JSON.stringify(value));
  await write("upload-work-schedule/package.json", { version: "1.2.3" });
  await write("upload-work-schedule/package-lock.json", {
    version: "1.2.3",
    packages: { "": { version: "1.2.3" } },
  });
  await write(".release-please-manifest.json", {
    "upload-work-schedule": "1.2.3",
  });
  assert.equal(await verifyReleaseVersion(directory, "v1.2.3"), "1.2.3");
  await assert.rejects(() => verifyReleaseVersion(directory, "v1.2.4"));
  await write("upload-work-schedule/package-lock.json", {
    version: "1.2.3",
    packages: { "": { version: "1.2.2" } },
  });
  await assert.rejects(() => verifyReleaseVersion(directory, "v1.2.3"));
});

test("first release uploads fixed version objects before latest and resolves metadata", async (t) => {
  const c = await context(t);
  const result = await c.publish("1.2.3");
  assert.equal(result.latestUpdated, true);
  assert.deepEqual(c.objects.get(`${base}/@latest`), c.objects.get(result.key));
  const metadata = JSON.parse(c.objects.get(`${base}/@latest.json`));
  assert.equal(metadata.commit, commit);
  assert.equal(metadata.sha256, hash(c.objects.get(metadata.key)));
  assert.equal(metadata.version, "1.2.3");
  const writes = c.events.filter((args) => args[0] === "api");
  const download = writes.find(
    (args) => args[args.indexOf("--key") + 1] === `${base}/@latest`,
  );
  assert.equal(download[download.indexOf("--cache-control") + 1], "no-cache");
  assert.equal(
    download[download.indexOf("--content-disposition") + 1],
    'attachment; filename="upload-work-schedule-1.2.3.zip"',
  );
  assert.equal(
    writes.at(-1)[writes.at(-1).indexOf("--key") + 1],
    `${base}/@latest.json`,
  );
  assert.deepEqual(
    [...c.objects.keys()].sort(),
    [
      metadata.key,
      `${base}/v1.2.3/SHA256SUMS`,
      `${base}/v1.2.3/release.json`,
      `${base}/@latest.json`,
      `${base}/@latest`,
    ].sort(),
  );
});

test("retry accepts identical fixed objects but refuses a different artifact for the same version", async (t) => {
  const c = await context(t);
  await c.publish("1.2.3");
  await c.publish("1.2.3");
  const latest = c.objects.get(`${base}/@latest.json`);
  await assert.rejects(
    () => c.publish("1.2.3", Buffer.from("different build")),
    /differs/,
  );
  assert.deepEqual(c.objects.get(`${base}/@latest.json`), latest);
});

test("backfilling an older release cannot downgrade latest", async (t) => {
  const c = await context(t);
  await c.publish("1.10.0");
  const result = await c.publish("1.9.9");
  assert.equal(result.latestUpdated, false);
  assert.ok(c.objects.has(result.key));
  assert.equal(
    JSON.parse(c.objects.get(`${base}/@latest.json`)).version,
    "1.10.0",
  );
  assert.deepEqual(
    c.objects.get(`${base}/@latest`),
    c.objects.get(`${base}/v1.10.0/upload-work-schedule-1.10.0.zip`),
  );
});

test("incomplete fixed release cannot advance latest and can resume without overwriting", async (t) => {
  const c = await context(t);
  await c.publish("1.2.3");
  c.options.fail = (args) => args.includes(`${base}/v1.2.4/release.json`);
  await assert.rejects(() => c.publish("1.2.4"));
  assert.equal(
    JSON.parse(c.objects.get(`${base}/@latest.json`)).version,
    "1.2.3",
  );
  c.options.fail = undefined;
  await c.publish("1.2.4");
  assert.equal(
    JSON.parse(c.objects.get(`${base}/@latest.json`)).version,
    "1.2.4",
  );
});

test("latest read failures cannot be mistaken for first publication", async (t) => {
  const c = await context(t);
  c.options.fail = (args) => args[0] === "cp";
  await assert.rejects(() => c.publish("1.2.3"));
  assert.equal(c.events.filter((args) => args[0] === "api").length, 0);
  c.options.fail = undefined;
  c.objects.set(`${base}/@latest.json`, Buffer.from("invalid json"));
  await assert.rejects(() => c.publish("1.2.3"));
  assert.equal(c.events.filter((args) => args[0] === "api").length, 0);
});

test("corrupt artifact checksum cannot produce OSS requests", async (t) => {
  const c = await context(t);
  await fs.writeFile(
    path.join(c.directory, "upload-work-schedule-1.2.3.zip"),
    "zip",
  );
  await fs.writeFile(path.join(c.directory, "SHA256SUMS"), "invalid");
  await assert.rejects(
    () =>
      publishRelease({
        directory: c.directory,
        tag: "v1.2.3",
        commit,
        bucket,
        run: c.events.push.bind(c.events),
      }),
    /checksum/,
  );
  assert.equal(c.events.length, 0);
});
