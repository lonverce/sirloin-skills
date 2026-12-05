import path from "node:path";
import { parseArgs } from "node:util";
import { randomUUID } from "node:crypto";
import {
  DataStore,
  exits,
  Problem,
  readJSON,
  requireThat,
  Status,
  VERSION,
  windowMonths,
  writeJSON,
} from "./core.js";
import { inspectRegion, inspectWorkbook } from "./workbook.js";
import { buildPlan, preview, saveProfile, validatePlan } from "./plan.js";
import { Client, discover } from "./client.js";
import { commitPlan, Execution, readExecution } from "./execute.js";

function executionSummary(e: Execution) {
  return {
    ...e,
    commits: e.commits.map(({ response, verification, ...c }) => ({
      ...c,
      ...(verification
        ? {
            verification: {
              status: verification.status,
              checked: verification.checked,
              differences: verification.differences,
              unverifiedCount: verification.unverified.length,
              unverifiedExamples: verification.unverified.slice(0, 5),
              saveCount: verification.saveCount,
            },
          }
        : {}),
    })),
  };
}
async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    strict: true,
    options: {
      input: { type: "string" },
      "data-dir": { type: "string" },
      help: { type: "boolean" },
    },
  });
  const command = positionals[0];
  if (values.help || !command)
    return {
      status: "ready" as Status,
      result: {
        commands: [
          "doctor",
          "list-stores",
          "inspect-workbook",
          "inspect-region",
          "discover-store",
          "build-plan",
          "validate-plan",
          "save-profile",
          "commit-plan",
          "show-run",
        ],
        usage:
          'node "<skill>/scripts/cli.mjs" <command> --input "<absolute JSON file>" [--data-dir "<directory>"]',
      },
    };
  requireThat(positionals.length === 1, "ARGUMENTS", "仅允许一个命令");
  const data = new DataStore(values["data-dir"]);
  if (command === "doctor")
    return {
      status: "ready" as Status,
      result: {
        node: process.version,
        platform: process.platform,
        arch: process.arch,
        dataDirectory: data.root,
        timezone: "Asia/Shanghai",
        allowedMonths: windowMonths(),
        networkChecked: false,
      },
    };
  requireThat(values.input, "INPUT", "命令需要 --input JSON 文件");
  const input = await readJSON(values.input);
  switch (command) {
    case "list-stores": {
      requireThat(
        typeof input.account === "string" && input.account.trim(),
        "ACCOUNT",
        "请输入员工号文本",
      );
      const c = new Client(
        { account: input.account, brand: "", store: "", year: 0, month: 0 },
        input,
      );
      return {
        status: "ready" as Status,
        result: { stores: await c.login(false) },
      };
    }
    case "inspect-workbook":
      return {
        status: "needs-input" as Status,
        result: await inspectWorkbook(input.file),
      };
    case "inspect-region":
      return {
        status: "needs-input" as Status,
        result: await inspectRegion(
          input.file,
          input.sheet,
          input.startRow,
          input.endRow,
          input.columns,
        ),
      };
    case "discover-store": {
      const options = {
        ...input,
        rosterBaseline: input.rosterBaseline
          ? await readJSON(input.rosterBaseline)
          : undefined,
      };
      const r = await discover(input.target, data, options),
        id = randomUUID(),
        snapshotFile = path.join(data.root, "snapshots", id + ".json");
      await writeJSON(snapshotFile, r.snapshot);
      return {
        status: (r.issues.length ? "needs-input" : "ready") as Status,
        result: { snapshotFile, ...r },
      };
    }
    case "build-plan": {
      const { plan, profileChanges } = await buildPlan(
        { ...input, snapshot: await readJSON(input.snapshot) },
        data,
      );
      const runId = await data.newRun(plan),
        issues = await validatePlan(plan);
      return {
        status: (issues.length ? "needs-input" : "ready") as Status,
        result: {
          runId,
          planFile: data.runFile(runId, "plan"),
          preview: preview(plan),
          validationIssues: issues,
          profileChanges,
        },
      };
    }
    case "validate-plan": {
      const plan = await readJSON(data.runFile(input.runId, "plan")),
        issues = await validatePlan(plan);
      return {
        status: (issues.length ? "blocked" : "ready") as Status,
        result: { runId: input.runId, preview: preview(plan), issues },
      };
    }
    case "save-profile": {
      const plan = await readJSON(data.runFile(input.runId, "plan")),
        issues = await validatePlan(plan);
      requireThat(!issues.length, "PLAN_INVALID", "计划仍有未解决问题");
      requireThat(
        input.confirmation?.confirmed === true &&
          input.confirmation.digest === plan.digest,
        "CONFIRMATION_REQUIRED",
        "保存映射前需取得用户对预览的确认",
      );
      await saveProfile(plan, data);
      return {
        status: "ready" as Status,
        result: {
          profileFile: data.profileFile(plan.target),
          digest: plan.digest,
        },
      };
    }
    case "commit-plan": {
      const plan = await readJSON(data.runFile(input.runId, "plan"));
      const result = await commitPlan(
        plan,
        input.runId,
        input.confirmation,
        data,
        input,
      );
      return { status: result.status, result: executionSummary(result) };
    }
    case "show-run": {
      const plan = await readJSON(data.runFile(input.runId, "plan")),
        execution = await readExecution(data, plan.digest);
      return {
        status: execution?.status ?? "ready",
        result: {
          runId: input.runId,
          preview: preview(plan),
          execution: execution ? executionSummary(execution) : null,
        },
      };
    }
    default:
      throw new Problem("COMMAND", "未知命令；使用 --help");
  }
}
try {
  const output = await main();
  process.stdout.write(
    JSON.stringify({ schemaVersion: VERSION, ...output }) + "\n",
  );
  process.exitCode = exits[output.status];
} catch (error) {
  const e =
    error instanceof Problem
      ? error
      : new Problem(
          "LOCAL_ERROR",
          "本地输入/文件/运行错误；请检查 JSON、路径及安装依赖",
        );
  process.stdout.write(
    JSON.stringify({
      schemaVersion: VERSION,
      status: "blocked",
      error: {
        code: e.code,
        message: e.message,
        ...(e.details ? { details: e.details } : {}),
      },
    }) + "\n",
  );
  process.exitCode = exits.blocked;
}
