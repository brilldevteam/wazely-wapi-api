import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { createCsv, createWorkbook, safeCell } from '../utils/report-export.js';

const columns = [{ key: 'customer', header: 'Customer' }, { key: 'notes', header: 'Notes' }];

test('CSV export includes UTF-8 BOM and safely escapes commas, quotes and formulas', () => {
  const csv = createCsv(columns, [{ customer: 'Müller, أحمد', notes: '=HYPERLINK("bad")' }]);
  const text = csv.toString('utf8');
  assert.equal(text.charCodeAt(0), 0xFEFF);
  assert.match(text, /"Müller, أحمد"/);
  assert.match(text, /"'=HYPERLINK\(""bad""\)"/);
});

test('cell safety protects all spreadsheet formula prefixes', () => {
  for (const value of ['=1+1', '+SUM(A1)', '-2+3', '@cmd']) assert.equal(safeCell(value), `'${value}`);
  assert.equal(safeCell('ordinary value'), 'ordinary value');
});

test('phone values remain plain text while other formulas stay neutralised', async () => {
  const phoneColumns = [{ key: 'customer', header: 'Customer' }, { key: 'phone', header: 'Phone' }];
  const rows = [{ customer: '=1+1', phone: '99900000006' }];
  const csv = createCsv(phoneColumns, rows).toString('utf8');
  assert.match(csv, /"'=1\+1","99900000006"/);
  assert.doesNotMatch(csv, /'\+?99900000006/);

  const output = await createWorkbook({ title: 'Phone test', columns: phoneColumns, rows });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(output);
  assert.equal(workbook.getWorksheet('Details').getCell('A2').value, "'=1+1");
  assert.equal(workbook.getWorksheet('Details').getCell('B2').value, '99900000006');
});

test('XLSX export creates summary and filtered detail sheets', async () => {
  const output = await createWorkbook({
    title: 'Test report', columns, rows: [{ customer: 'Aadhil', notes: 'Ready' }],
    summary: [['Conversations', 1]], filters: [['channel', 'whatsapp']]
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(output);
  assert.deepEqual(workbook.worksheets.map((sheet) => sheet.name), ['Summary', 'Details']);
  assert.equal(workbook.getWorksheet('Details').getCell('A2').value, 'Aadhil');
  assert.ok(workbook.getWorksheet('Details').autoFilter);
});
