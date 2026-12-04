import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Runtime dependencies remain external; the release has a production-only npm lockfile.
// This avoids platform-specific binaries and keeps upstream library licenses intact.
for (const [entry, output] of [
  ["cli.ts", "cli.mjs"],
  ["index.ts", "library.mjs"],
]) {
  await build({
    entryPoints: [path.join(root, "src", entry)],
    outfile: path.join(root, "scripts", output),
    bundle: true,
    packages: "external",
    platform: "node",
    format: "esm",
    target: "node22",
    sourcemap: false,
  });
}
