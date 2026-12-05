import { readFile } from "node:fs/promises";
import path from "node:path";

export function releaseVersion(tag) {
  if (
    typeof tag !== "string" ||
    !/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag)
  )
    throw new Error("Only stable release tags such as v1.2.3 are supported");
  return tag.slice(1);
}

export function compareVersions(a, b) {
  const left = releaseVersion(`v${a}`).split(".").map(BigInt);
  const right = releaseVersion(`v${b}`).split(".").map(BigInt);
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  }
  return 0;
}

export async function verifyReleaseVersion(root, tag) {
  const version = releaseVersion(tag);
  const read = async (file) =>
    JSON.parse(await readFile(path.join(root, file), "utf8"));
  const pkg = await read("upload-work-schedule/package.json");
  const lock = await read("upload-work-schedule/package-lock.json");
  const manifest = await read(".release-please-manifest.json");
  if (
    [
      pkg.version,
      lock.version,
      lock.packages?.[""]?.version,
      manifest["upload-work-schedule"],
    ].some((value) => value !== version)
  )
    throw new Error(
      "Tag, package.json, package-lock.json and release manifest versions must match",
    );
  return version;
}
