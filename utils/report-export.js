import ExcelJS from 'exceljs';

const DANGEROUS_CELL = /^[\t\r ]*[=+\-@]/;
const PHONE_CELL = /^\+?\d{6,15}$/;

export const safeCell = (value) => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  const text = value instanceof Date ? value.toISOString() : String(value);
  if (PHONE_CELL.test(text)) return text;
  return DANGEROUS_CELL.test(text) ? `'${text}` : text;
};

const csvCell = (value) => `"${String(safeCell(value)).replaceAll('"', '""')}"`;

export const createCsv = (columns, rows) => {
  const lines = [columns.map((column) => csvCell(column.header)).join(',')];
  rows.forEach((row) => lines.push(columns.map((column) => csvCell(row[column.key])).join(',')));
  return Buffer.from(`\uFEFF${lines.join('\r\n')}`, 'utf8');
};

export const createWorkbook = async ({ title, columns, rows, summary = [], filters = [] }) => {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Wazely CRM';
  workbook.created = new Date();

  const summarySheet = workbook.addWorksheet('Summary', { views: [{ state: 'frozen', ySplit: 1 }] });
  summarySheet.columns = [{ key: 'label', width: 34 }, { key: 'value', width: 28 }];
  summarySheet.addRow([safeCell(title), '']);
  summarySheet.addRows([...summary, ['', ''], ['Applied filters', ''], ...filters].map((row) => row.map(safeCell)));
  summarySheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 14 };
  summarySheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF059669' } };
  summarySheet.getColumn(1).font = { bold: true };

  const detailSheet = workbook.addWorksheet('Details', { views: [{ state: 'frozen', ySplit: 1 }] });
  detailSheet.columns = columns.map((column) => ({ ...column, width: column.width || 18 }));
  rows.forEach((row) => detailSheet.addRow(Object.fromEntries(columns.map((column) => [column.key, safeCell(row[column.key])]))));
  detailSheet.autoFilter = { from: 'A1', to: `${detailSheet.getColumn(columns.length).letter}1` };
  detailSheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  detailSheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
  detailSheet.getRow(1).alignment = { vertical: 'middle' };
  detailSheet.eachRow((row) => { row.alignment = { vertical: 'top', wrapText: true }; });

  return Buffer.from(await workbook.xlsx.writeBuffer());
};

export const humanDuration = (milliseconds) => {
  if (milliseconds === null || milliseconds === undefined) return 'Not recorded';
  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};
