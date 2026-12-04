import { promises as fs } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { mockServer, targetNow, workbook } from "./demo-support.mjs";

// An optional, completely synthetic sandbox for employee installation checks and Agent trials.
const { values } = parseArgs({ options: { directory: { type: "string" } } });
if (!values.directory)
  throw new Error(
    'Usage: node start-demo.mjs --directory "<absolute directory>"',
  );
const directory = path.resolve(values.directory);
await fs.mkdir(directory, { recursive: true });
const server = await mockServer(),
  target = targetNow(),
  w = await workbook(directory);
const context = { schemaVersion: 1, ...w, target, mockUrl: server.url };
const contextFile = path.join(directory, "demo-context.json");
await fs.writeFile(contextFile, JSON.stringify(context, null, 2) + "\n");
process.stdout.write(
  JSON.stringify({
    schemaVersion: 1,
    status: "ready",
    result: {
      contextFile,
      ...context,
      note: "仅合成数据和本机模拟服务；结束后 Ctrl+C",
    },
  }) + "\n",
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, async () => {
    await server.close();
    process.exit(0);
  });
