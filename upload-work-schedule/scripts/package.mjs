import { promises as fs } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createHash } from "node:crypto";
import { zipSync } from "fflate";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { version } = JSON.parse(
  await fs.readFile(path.join(root, "package.json"), "utf8"),
);
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version))
  throw new Error(
    "Release packaging requires a stable major.minor.patch version",
  );
const destination = path.resolve(root, "../dist/upload-work-schedule");
// Only this generated release directory is replaced. Git/OpenSpec and employee data are outside it.
await fs.rm(destination, { recursive: true, force: true });
await fs.mkdir(destination, { recursive: true });
for (const name of [
  "SKILL.md",
  "package.json",
  "package-lock.json",
  "references",
  "src",
  "scripts",
  "tests",
  "tsconfig.json",
]) {
  await fs.cp(path.join(root, name), path.join(destination, name), {
    recursive: true,
    force: true,
  });
}
// The release is small enough to zip in memory; no shell commands or platform binaries are needed.
const files = {};
const checksums = {};
async function collect(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink())
      throw new Error("Symbolic links cannot enter the standalone release");
    if (entry.isDirectory()) await collect(file);
    else {
      const relative = path
        .relative(destination, file)
        .split(path.sep)
        .join("/");
      const bytes = await fs.readFile(file);
      files["upload-work-schedule/" + relative] = bytes;
      checksums[relative] = createHash("sha256").update(bytes).digest("hex");
    }
  }
}
await collect(destination);
const manifest = Buffer.from(
  JSON.stringify({ schemaVersion: 1, version, sha256: checksums }, null, 2) +
    "\n",
);
await fs.writeFile(path.join(destination, "manifest.json"), manifest);
files["upload-work-schedule/manifest.json"] = manifest;
const filename = `upload-work-schedule-${version}.zip`;
const zip = path.resolve(root, "../dist", filename);
// ZIP stores local DOS timestamps. Fixed local fields and sorted entries make a rebuild reproducible.
const bytes = zipSync(files, { level: 6, mtime: new Date(1980, 0, 1) });
await fs.writeFile(zip, bytes);
const checksumFile = path.resolve(root, "../dist/SHA256SUMS");
await fs.writeFile(
  checksumFile,
  `${createHash("sha256").update(bytes).digest("hex")}  ${filename}\n`,
);
console.log(
  JSON.stringify({ directory: destination, zip, checksumFile, version }),
);
