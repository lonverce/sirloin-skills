import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { compareVersions, releaseVersion } from "./release-version.mjs";

const skill = "upload-work-schedule";
const prefix = `skills/${skill}`;
const latestKey = `${prefix}/@latest.json`;
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const ossutil = (args) =>
  execFileSync("ossutil", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

// Run only in the serialized publication job. Tests inject a fake OSS CLI; no credentials are stored here.
export async function publishRelease({
  directory,
  tag,
  commit,
  bucket,
  run = ossutil,
}) {
  const version = releaseVersion(tag);
  if (!/^[a-f0-9]{40}$/.test(commit ?? ""))
    throw new Error("A full release commit SHA is required");
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket ?? ""))
    throw new Error("Invalid OSS bucket name");
  const archive = `${skill}-${version}.zip`;
  const archiveBytes = await fs.readFile(path.join(directory, archive));
  const sha256 = digest(archiveBytes);
  const checksumBytes = await fs.readFile(path.join(directory, "SHA256SUMS"));
  if (checksumBytes.toString() !== `${sha256}  ${archive}\n`)
    throw new Error("The artifact checksum or version does not match");
  const key = `${prefix}/${tag}/${archive}`;
  const metadata = {
    schemaVersion: 1,
    name: skill,
    version,
    tag,
    commit,
    archive,
    sha256,
    key,
  };
  const metadataBytes = Buffer.from(JSON.stringify(metadata, null, 2) + "\n");
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "skill-publish-"));
  const get = async (objectKey) => {
    const destination = path.join(temp, "download");
    await run(["cp", "-f", `oss://${bucket}/${objectKey}`, destination]);
    return fs.readFile(destination);
  };
  const getOptional = async (objectKey) => {
    try {
      return await get(objectKey);
    } catch (error) {
      const detail = String(error.stderr ?? "") + String(error.stdout ?? "");
      if (/\bNoSuchKey\b/.test(detail)) return undefined;
      throw error;
    }
  };
  const put = async (
    objectKey,
    bytes,
    {
      mutable = false,
      contentType = "application/octet-stream",
      contentDisposition,
    } = {},
  ) => {
    // Preflight also protects existing versions in buckets where versioning ignores forbid-overwrite.
    // The workflow serializes every publication to this namespace, including manual backfills.
    if (!mutable) {
      const existing = await getOptional(objectKey);
      if (existing !== undefined) {
        if (!existing.equals(bytes))
          throw new Error(`Existing release object differs: ${objectKey}`);
        return;
      }
    }
    const source = path.join(temp, "upload");
    await fs.writeFile(source, bytes);
    try {
      await run([
        "api",
        "put-object",
        "--bucket",
        bucket,
        "--key",
        objectKey,
        "--body",
        `file://${source}`,
        "--content-type",
        contentType,
        "--cache-control",
        mutable ? "no-cache" : "public,max-age=31536000,immutable",
        `--forbid-overwrite=${!mutable}`,
        ...(contentDisposition
          ? ["--content-disposition", contentDisposition]
          : []),
      ]);
    } catch (error) {
      if (mutable) throw error;
      // A retry may encounter an already uploaded file. Only identical bytes count as success.
      if (!(await get(objectKey)).equals(bytes))
        throw new Error(`Existing release object differs: ${objectKey}`);
    }
  };
  try {
    let current;
    const currentBytes = await getOptional(latestKey);
    if (currentBytes !== undefined) {
      current = JSON.parse(currentBytes.toString("utf8"));
      if (
        current.schemaVersion !== 1 ||
        current.name !== skill ||
        current.tag !== `v${current.version}` ||
        current.key !==
          `${prefix}/${current.tag}/${skill}-${current.version}.zip`
      )
        throw new Error("Invalid latest release metadata");
      releaseVersion(current.tag);
    }
    await put(key, archiveBytes, { contentType: "application/zip" });
    await put(`${prefix}/${tag}/SHA256SUMS`, checksumBytes, {
      contentType: "text/plain",
    });
    await put(`${prefix}/${tag}/release.json`, metadataBytes, {
      contentType: "application/json",
    });
    if (current && compareVersions(version, current.version) < 0)
      return { ...metadata, latestUpdated: false };
    // A small mutable ZIP copy supports explicit cache and download headers in ossutil 2.x.
    await put(`${prefix}/@latest`, archiveBytes, {
      mutable: true,
      contentType: "application/zip",
      contentDisposition: `attachment; filename="${archive}"`,
    });
    // Installers should resolve this JSON and use its fixed key + checksum. It is the final publication marker.
    await put(latestKey, metadataBytes, {
      mutable: true,
      contentType: "application/json",
    });
    return { ...metadata, latestUpdated: true };
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  const result = await publishRelease({
    directory: process.env.ARTIFACT_DIRECTORY ?? "artifact",
    tag: process.env.RELEASE_TAG,
    commit: process.env.RELEASE_COMMIT,
    bucket: process.env.OSS_BUCKET,
  });
  console.log(JSON.stringify(result));
  if (process.env.GITHUB_STEP_SUMMARY)
    await fs.appendFile(
      process.env.GITHUB_STEP_SUMMARY,
      `Published \`${result.tag}\` to \`oss://${process.env.OSS_BUCKET}/${result.key}\`.\n\nLatest updated: ${result.latestUpdated}\n`,
    );
}
