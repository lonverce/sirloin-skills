import { promises as fs } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createHash } from "node:crypto";
import { zipSync } from "fflate";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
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
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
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
  JSON.stringify(
    { schemaVersion: 1, version: "1.0.0", sha256: checksums },
    null,
    2,
  ) + "\n",
);
await fs.writeFile(path.join(destination, "manifest.json"), manifest);
files["upload-work-schedule/manifest.json"] = manifest;
const zip = path.resolve(root, "../dist/upload-work-schedule-1.0.0.zip");
await fs.writeFile(zip, zipSync(files, { level: 6 }));
console.log(JSON.stringify({ directory: destination, zip }));
