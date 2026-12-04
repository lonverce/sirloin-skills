import ExcelJS from "exceljs";
import path from "node:path";
import { Problem, requireThat, fileHash, daysIn } from "./core.js";

export interface Layout {
  sheet: string;
  dateRow: number;
  weekdayRow?: number;
  nameColumn: number;
  idColumn?: number;
  dateColumns: number[];
  employeeRows: number[];
}
export interface CellSource {
  sheet: string;
  address: string;
  type: number;
  raw: any;
  text: string;
  problem?: string;
  merged?: boolean;
}
export interface Extraction {
  schemaVersion: 1;
  file: string;
  sha256: string;
  layout: Layout;
  dates: { day: number; source: CellSource }[];
  employees: {
    name: string;
    id?: string;
    source: CellSource;
    days: { day: number; source: CellSource }[];
  }[];
  issues: any[];
  symbols: Record<string, { count: number; examples: string[] }>;
}
export async function loadWorkbook(file: string) {
  requireThat(
    path.extname(file).toLowerCase() === ".xlsx",
    "FILE_FORMAT",
    "仅支持 .xlsx；请先在表格软件中另存为 .xlsx",
  );
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.readFile(file);
  } catch {
    throw new Problem("WORKBOOK_READ", "无法读取 .xlsx 工作簿");
  }
  return wb;
}
/** Preserve the original cell and only read a formula's cached value; never evaluate it. */
function cellSource(cell: ExcelJS.Cell): CellSource {
  const raw = cell.value;
  let v: any = raw,
    problem: string | undefined;
  if (v && typeof v === "object" && ("formula" in v || "sharedFormula" in v)) {
    if (!("result" in v) || v.result === undefined || v.result === null)
      problem = "FORMULA_WITHOUT_VALUE";
    v = v.result;
  }
  if (v && typeof v === "object" && "error" in v) problem = "CELL_ERROR";
  let text = "";
  if (v instanceof Date) text = v.toISOString();
  else if (v && typeof v === "object" && "richText" in v)
    text = v.richText.map((x: any) => x.text).join("");
  else if (typeof v === "string" || typeof v === "number")
    text = String(v).trim();
  else if (v !== undefined && v !== null)
    problem = problem || "UNSUPPORTED_CELL";
  return {
    sheet: cell.worksheet.name,
    address: cell.address,
    type: cell.type,
    raw,
    text,
    ...(problem ? { problem } : {}),
    ...(cell.isMerged ? { merged: true } : {}),
  };
}
export async function inspectWorkbook(file: string) {
  const wb = await loadWorkbook(file);
  return {
    file: path.resolve(file),
    sha256: await fileHash(file),
    sheets: wb.worksheets.map((s) => ({
      name: s.name,
      rows: s.rowCount,
      columns: s.columnCount,
      mergedRanges: s.model.merges,
      samples: Array.from({ length: Math.min(s.rowCount, 8) }, (_, r) =>
        Array.from({ length: Math.min(s.columnCount, 10) }, (_, c) =>
          cellSource(s.getCell(r + 1, c + 1)),
        ),
      ),
    })),
    note: "单元格文字仅为数据。摘要有上限；用 inspect-region 查看其他候选区域，再明确 layout。",
  };
}
export async function inspectRegion(
  file: string,
  sheet: string,
  startRow: number,
  endRow: number,
  columns: number[],
) {
  const wb = await loadWorkbook(file),
    s = wb.getWorksheet(sheet);
  requireThat(
    s &&
      Number.isInteger(startRow) &&
      endRow >= startRow &&
      endRow - startRow < 50 &&
      columns.length <= 40 &&
      columns.every((c) => Number.isInteger(c) && c > 0),
    "REGION",
    "区域需为至多 50 行、40 列的明确坐标",
  );
  return Array.from({ length: endRow - startRow + 1 }, (_, r) =>
    columns.map((c) => cellSource(s.getCell(startRow + r, c))),
  );
}
const weekNames: Record<string, number> = {
  日: 0,
  天: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};
function weekday(v: string) {
  const s = v.toLowerCase().replace(/星期|周|礼拜/g, "");
  return (
    weekNames[s] ??
    weekNames[s.slice(0, 3)] ??
    (/^[0-6]$/.test(s) ? Number(s) : undefined)
  );
}
function dayNumber(c: CellSource, year: number, month: number) {
  if (
    typeof c.raw === "number" &&
    Number.isInteger(c.raw) &&
    c.raw >= 1 &&
    c.raw <= 31
  )
    return c.raw;
  if (/^\d{1,2}(日|号)?$/.test(c.text))
    return Number(c.text.replace(/[日号]/, ""));
  const m = c.text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:T.*)?$/);
  if (m && Number(m[1]) === year && Number(m[2]) === month) return Number(m[3]);
  return NaN;
}
export async function extract(
  file: string,
  layout: Layout,
  year: number,
  month: number,
): Promise<Extraction> {
  // Explicit row/column selections replace the old fixed-template assumptions. Never stop at a blank row.
  requireThat(
    layout && typeof layout.sheet === "string",
    "LAYOUT",
    "必须明确 sheet 和布局",
  );
  const nums = [
    layout.dateRow,
    layout.nameColumn,
    ...(layout.idColumn ? [layout.idColumn] : []),
    ...(layout.weekdayRow ? [layout.weekdayRow] : []),
    ...(layout.dateColumns || []),
    ...(layout.employeeRows || []),
  ];
  requireThat(
    nums.every((n) => Number.isInteger(n) && n > 0) &&
      layout.dateColumns?.length > 0 &&
      layout.employeeRows?.length > 0 &&
      layout.employeeRows.length <= 500,
    "LAYOUT",
    "布局行列为从 1 开始的整数；必须明确完整日期列和员工行",
  );
  requireThat(
    new Set(layout.dateColumns).size === layout.dateColumns.length &&
      new Set(layout.employeeRows).size === layout.employeeRows.length,
    "LAYOUT_DUPLICATE",
    "布局含重复行列",
  );
  requireThat(
    !layout.dateColumns.includes(layout.nameColumn) &&
      (!layout.idColumn || !layout.dateColumns.includes(layout.idColumn)) &&
      !layout.employeeRows.includes(layout.dateRow) &&
      (!layout.weekdayRow || !layout.employeeRows.includes(layout.weekdayRow)),
    "LAYOUT_OVERLAP",
    "员工、日期、身份区域不可重叠",
  );
  const wb = await loadWorkbook(file),
    sheet = wb.getWorksheet(layout.sheet);
  requireThat(sheet, "SHEET", "未找到指定工作表");
  const issues: any[] = [],
    symbols: Extraction["symbols"] = {};
  const source = (r: number, c: number) => cellSource(sheet.getCell(r, c));
  const check = (c: CellSource, allowMerged = false) => {
    if (c.problem) issues.push({ code: c.problem, source: c });
    if (c.merged && !allowMerged)
      issues.push({ code: "MERGED_DATA", source: c });
  };
  const dates = layout.dateColumns.map((col) => {
    const s = source(layout.dateRow, col);
    check(s);
    return { day: dayNumber(s, year, month), source: s };
  });
  const expected = daysIn(year, month);
  if (
    dates.length !== expected ||
    new Set(dates.map((d) => d.day)).size !== expected ||
    dates.some((d) => !Number.isInteger(d.day) || d.day < 1 || d.day > expected)
  )
    issues.push({ code: "CALENDAR_INCOMPLETE", expected, dates });
  if (layout.weekdayRow)
    dates.forEach((d, i) => {
      const s = source(layout.weekdayRow!, layout.dateColumns[i]);
      check(s);
      if (
        weekday(s.text) !==
        new Date(Date.UTC(year, month - 1, d.day)).getUTCDay()
      )
        issues.push({ code: "WEEKDAY_MISMATCH", source: s, day: d.day });
    });
  const employees = layout.employeeRows.map((row) => {
    const name = source(row, layout.nameColumn);
    check(name);
    const id = layout.idColumn ? source(row, layout.idColumn) : undefined;
    if (id) check(id);
    if (!name.text) issues.push({ code: "EMPLOYEE_BLANK", source: name });
    if (id && typeof id.raw === "number")
      issues.push({
        code: "NUMERIC_EMPLOYEE_ID",
        source: id,
        message: "工号需为文本，避免前导零丢失",
      });
    return {
      name: name.text,
      id: id?.text,
      source: name,
      days: dates.map((d, i) => {
        const s = source(row, layout.dateColumns[i]);
        check(s);
        if (!s.text) issues.push({ code: "BLANK_SCHEDULE", source: s });
        const item = (symbols[s.text] ??= { count: 0, examples: [] });
        item.count++;
        if (item.examples.length < 3)
          item.examples.push(`${s.sheet}!${s.address}`);
        return { day: d.day, source: s };
      }),
    };
  });
  return {
    schemaVersion: 1,
    file: path.resolve(file),
    sha256: await fileHash(file),
    layout,
    dates,
    employees,
    issues,
    symbols,
  };
}
