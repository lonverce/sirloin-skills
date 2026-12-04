import ExcelJS from "exceljs";
import http from "node:http";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { windowMonths, daysIn } from "../scripts/library.mjs";

export const roster = [
  { id: "0001", name: "演示员工甲", notInWork: false },
  { id: "0002", name: "演示员工乙", notInWork: false },
  { id: "0003", name: "演示员工丙", notInWork: true },
];
export const shifts = [
  {
    id: "S01",
    name: "日班",
    startTime: "09:00",
    endTime: "17:00",
    share: "false",
  },
  {
    id: "S02",
    name: "晚班",
    startTime: "13:00",
    endTime: "21:00",
    share: "false",
  },
];
export function targetNow() {
  const [year, month] = windowMonths()[0].split("-").map(Number);
  return { account: "demo-account", brand: "DEMO", store: "M001", year, month };
}
export async function workbook(
  dir,
  { target = targetNow(), variant = false, rows = 2, change } = {},
) {
  await fs.mkdir(dir, { recursive: true });
  const book = new ExcelJS.Workbook();
  book.addWorksheet("说明").getCell("A1").value = "合成测试数据";
  const s = book.addWorksheet(variant ? "变体 排班" : "月排班");
  const first = variant ? 6 : 4,
    dateRow = variant ? 3 : 2,
    firstCol = variant ? 5 : 3,
    nameCol = variant ? 3 : 1,
    idCol = variant ? 2 : 2;
  s.mergeCells(1, firstCol, 1, firstCol + 3);
  s.getCell(1, firstCol).value = "排班演示";
  const n = daysIn(target.year, target.month),
    columns = Array.from({ length: n }, (_, i) => firstCol + i);
  columns.forEach((c, i) => {
    s.getCell(dateRow, c).value = i + 1;
    s.getCell(dateRow + 1, c).value = "日一二三四五六"[
      new Date(Date.UTC(target.year, target.month - 1, i + 1)).getUTCDay()
    ];
  });
  for (let r = 0; r < rows; r++) {
    s.getCell(first + r, nameCol).value = roster[r]?.name ?? "未知员工";
    s.getCell(first + r, idCol).value = roster[r]?.id ?? "9999";
    columns.forEach((c, i) => {
      s.getCell(first + r, c).value = i === 0 ? "OFF" : i === 1 ? "A+2" : "A";
    });
  }
  if (change) change(s, { first, dateRow, columns, nameCol, idCol });
  const file = path.join(dir, "排班 样例.xlsx");
  await book.xlsx.writeFile(file);
  return {
    file,
    layout: {
      sheet: s.name,
      dateRow,
      weekdayRow: dateRow + 1,
      nameColumn: nameCol,
      idColumn: idCol,
      dateColumns: columns,
      employeeRows: Array.from({ length: rows }, (_, i) => first + i),
    },
  };
}
export const mapping = {
  A: { kind: "shift", shiftId: "S01" },
  OFF: { kind: "rest", label: "休息" },
};
export const overtimeRules = [{ baseSymbol: "A", direction: "post" }];
export function snapshot(
  target = targetNow(),
  endpoint = "http://127.0.0.1:1",
) {
  return {
    schemaVersion: 1,
    target,
    endpoint,
    roster,
    rosterComplete: true,
    shifts,
    branch: "normal",
    calendar: "synthetic",
    discoveredAt: "2026-12-05T00:00:00Z",
  };
}

/** Stateful ASP.NET-shaped fake. It never forwards traffic to any other server. */
export async function mockServer(options = {}) {
  const events = [],
    sessions = new Map();
  let additionalPending = options.additional ?? false,
    active = 0,
    maxActive = 0;
  const server = http.createServer(async (req, res) => {
    const step = req.url.split("/").pop();
    let body;
    try {
      let text = "";
      for await (const part of req) text += part;
      body = JSON.parse(text);
    } catch {
      res.writeHead(400);
      res.end();
      return;
    }
    const event = { step, body, cookiePresent: !!req.headers.cookie };
    events.push(event);
    if (options.delayMs)
      await new Promise((r) => setTimeout(r, options.delayMs));
    let sid = req.headers.cookie?.match(/sid=([\w-]+)/)?.[1];
    if (step === "step1_Commit") {
      sid = randomUUID();
      sessions.set(sid, { selected: [] });
      res.setHeader("Set-Cookie", `sid=${sid}; Path=/; HttpOnly`);
    }
    if (!sid || !sessions.has(sid)) {
      res.writeHead(403);
      res.end();
      return;
    }
    const session = sessions.get(sid);
    if (options.htmlAt === step) {
      res.end("<html>login</html>");
      return;
    }
    if (options.redirectAt === step) {
      res.writeHead(302, { Location: "/Login.aspx" });
      res.end();
      return;
    }
    if (options.maintenanceAt === step) {
      res.writeHead(302, {
        Location:
          "/zMsg.aspx?Msg=" +
          encodeURIComponent("系统维护中，请于工作时间使用"),
      });
      res.end();
      return;
    }
    if (options.malformedAt === step) {
      res.end(JSON.stringify({ d: "not json" }));
      return;
    }
    const send = (Data, extra = {}) => {
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          d: JSON.stringify({ err: 0, RtnMsg: "ok", Data, ...extra }),
        }),
      );
    };
    const fail = () => {
      res.end(
        JSON.stringify({
          d: JSON.stringify({
            err: 9,
            RtnMsg: "synthetic failure",
            Data: null,
          }),
        }),
      );
    };
    if (
      options.failAt === step ||
      (options.failAfterAdditional &&
        !additionalPending &&
        step === "step3_Commit")
    ) {
      fail();
      return;
    }
    const off = (ids) => ({
      workDay: [],
      Calendar: "synthetic",
      BAList: ids.map((id) => ({
        id,
        name: roster.find((r) => r.id === id)?.name,
        restDays: "1",
        restWeek: "",
      })),
    });
    const rest = (ids) => ({
      Calendar: "synthetic",
      BAList: ids.map((id) => ({
        employeeNo: id,
        name: roster.find((r) => r.id === id)?.name,
        FreeDays: "",
        restTime: 0,
      })),
    });
    const pre = (ids) => ({
      Calendar: "synthetic",
      WorkShift: options.changedShifts ?? shifts,
      BAList: ids.map((id) => ({
        employeeNo: id,
        name: roster.find((r) => r.id === id)?.name,
        value: "",
        WaiCuShopInfo: options.assignments ?? "[]",
      })),
      restDays: {},
      workDay: {},
      arrLeaves: Object.fromEntries(ids.map((id) => [id, []])),
      arrLeaveWFName: Object.fromEntries(ids.map((id) => [id, {}])),
      objAuditStatus: {},
      ThisMonthPublicHolidays: "",
      ...options.preExtra,
    });
    switch (step) {
      case "step1_Commit":
        active++;
        maxActive = Math.max(maxActive, active);
        send(
          JSON.stringify([
            { storeNo: "M001", brandNo: "DEMO", name: "演示门店" },
          ]),
        );
        break;
      case "step2_Commit":
        send(
          additionalPending
            ? off(options.newIds ?? ["0001"])
            : JSON.stringify(
                (options.roster ?? roster).map((r) => ({
                  employeeNo: r.id,
                  employeeName: r.name,
                  notInWork: r.notInWork ?? false,
                })),
              ),
          {
            bNeedAddWorkShift: additionalPending,
            WaiCuWFName: options.externalShiftName ?? "外促支援",
          },
        );
        break;
      case "step3_Commit":
        session.selected = JSON.parse(body.step3Data)
          .InWork.split(",")
          .filter(Boolean);
        send(
          JSON.stringify([
            {
              ...(options.promotionYear
                ? { year: Number(body.year) }
                : { day: 1 }),
              month: Number(body.month),
              selected: options.promotion ?? false,
              selectOn: true,
            },
          ]),
        );
        break;
      case "step4_Commit":
        send(off(session.selected));
        break;
      case "step5_Commit":
        session.rest = Object.fromEntries(
          JSON.parse(body.step5Data).map((x) => [x.id, x.restDays]),
        );
        send(rest(session.selected));
        break;
      case "step6_Commit":
        active--;
        send(pre(session.selected));
        break;
      case "AddStep1_Commit":
        session.selected = body.employees.split(",");
        session.rest = Object.fromEntries(
          JSON.parse(body.AddStep1Data).map((x) => [x.id, x.restDays]),
        );
        send(rest(session.selected));
        break;
      case "AddStep2_Commit":
        active--;
        send(pre(session.selected));
        break;
      case "step7_CommitWorkShift": {
        if (body.sType === "2" && !options.repeatAdditional)
          additionalPending = false;
        if (options.timeoutCommit) {
          await new Promise((r) => setTimeout(r, 200));
          res.destroy();
          return;
        }
        if (options.businessCommitError) {
          fail();
          return;
        }
        const ids = body.employees.split(","),
          data = JSON.parse(body.step7Data),
          n = daysIn(Number(body.year), Number(body.month));
        const BAData = Object.fromEntries(
          ids.map((id) => {
            const entries = Object.fromEntries(
              data[id]
                .split("|")
                .filter(Boolean)
                .map((v) => {
                  const [d, shiftId, preOt, postOt] = v.split(",");
                  return [
                    d,
                    { shiftId, preOt: Number(preOt), postOt: Number(postOt) },
                  ];
                }),
            );
            return [
              id,
              Object.fromEntries(
                Array.from({ length: n }, (_, i) => {
                  const e = entries[i + 1],
                    shift = shifts.find((s) => s.id === e?.shiftId);
                  return [
                    "Day" + (i + 1),
                    {
                      noWorkShift: !e,
                      workShiftName: shift?.name ?? "",
                      workShiftHour: e ? String(8 + e.preOt + e.postOt) : "0",
                    },
                  ];
                }),
              ),
            ];
          }),
        );
        if (options.mismatch && BAData[ids[0]])
          BAData[ids[0]].Day2.workShiftName = "另一个班次";
        send(
          options.omitVerification
            ? { SaveCount: 5 }
            : {
                SaveCount: 5,
                TotalDays: n,
                storeName: "演示门店",
                BAList: ids.map((id) => ({
                  empNo: id,
                  name: roster.find((r) => r.id === id)?.name,
                })),
                BAData,
              },
        );
        break;
      }
      default:
        res.writeHead(404);
        res.end();
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    events,
    get maxActive() {
      return maxActive;
    },
    async close() {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    },
  };
}
