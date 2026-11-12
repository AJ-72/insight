import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { pretty } from '../lib/dates.js';

const cell = (col, v) => {
  if (v === null || v === undefined || v === '') return '';
  if (col.type === 'date') return typeof v === 'string' ? pretty(v.slice(0, 10)) : pretty(new Date(v).toISOString().slice(0, 10));
  if (col.type === 'percent') return `${v}%`;
  return String(v).replace(/_/g, (m, off, s) => (col.key === 'status' || col.key === 'priority' || col.key === 'person_type' || col.key === 'type' ? ' ' : m));
};

export async function toXlsx(rep, orgName) {
  const wb = new ExcelJS.Workbook(); wb.creator = orgName; wb.created = new Date();
  const ws = wb.addWorksheet(rep.title.replace(/[*?:\\/\[\]]/g, '-').slice(0, 31), { views: [{ state: 'frozen', ySplit: 4 + (rep.summary?.length ? 1 : 0) }] });
  ws.addRow([orgName]).font = { bold: true, size: 14, color: { argb: 'FF0F4C5C' } };
  ws.addRow([rep.title]).font = { bold: true, size: 12 };
  ws.addRow([`Generated ${new Date(rep.generated_at).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata' })}` + (rep.filters_text ? ` · ${rep.filters_text}` : '')]).font = { italic: true, color: { argb: 'FF666666' } };
  if (rep.summary?.length) ws.addRow(rep.summary.map(([k, v]) => `${k}: ${v}`));
  const head = ws.addRow(rep.columns.map((c) => c.label));
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F4C5C' } }; c.alignment = { vertical: 'middle', wrapText: true }; });
  for (const r of rep.rows) {
    const row = ws.addRow(rep.columns.map((c) => {
      const v = r[c.key];
      if (c.type === 'number' || c.type === 'percent') return v === null || v === undefined ? null : Number(v);
      return cell(c, v);
    }));
    row.alignment = { vertical: 'top', wrapText: true };
  }
  rep.columns.forEach((c, i) => {
    const longest = Math.max(c.label.length, ...rep.rows.slice(0, 200).map((r) => String(cell(c, r[c.key])).length));
    ws.getColumn(i + 1).width = Math.min(Math.max(10, longest + 2), 60);
  });
  ws.autoFilter = { from: { row: head.number, column: 1 }, to: { row: head.number, column: rep.columns.length } };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function toPdf(rep, orgName) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 28, info: { Title: rep.title, Author: orgName } });
    const chunks = []; doc.on('data', (d) => chunks.push(d)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    const W = doc.page.width - 56; const teal = '#0f4c5c';
    doc.fillColor(teal).fontSize(15).font('Helvetica-Bold').text(orgName);
    doc.fillColor('#111').fontSize(12).text(rep.title);
    doc.fillColor('#666').fontSize(8).font('Helvetica').text(`Generated ${new Date(rep.generated_at).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata' })}${rep.filters_text ? ' · ' + rep.filters_text : ''}`);
    if (rep.summary?.length) doc.moveDown(0.3).fillColor('#222').fontSize(9).text(rep.summary.map(([k, v]) => `${k}: ${v}`).join('   |   '));
    doc.moveDown(0.6);

    // Column widths: proportional to content length, clamped.
    const cols = rep.columns;
    const lens = cols.map((c) => Math.min(40, Math.max(c.label.length * 0.9, ...rep.rows.slice(0, 60).map((r) => String(cell(c, r[c.key])).length), 4)));
    const total = lens.reduce((a, b) => a + b, 0);
    const widths = lens.map((l) => (l / total) * W);
    const fontSize = cols.length > 11 ? 6.5 : cols.length > 8 ? 7.5 : 8.5;
    const drawHead = () => {
      const y = doc.y; let x = 28;
      doc.rect(28, y, W, 18).fill(teal);
      doc.fillColor('#fff').font('Helvetica-Bold').fontSize(fontSize);
      cols.forEach((c, i) => { doc.text(c.label, x + 3, y + 5, { width: widths[i] - 6, height: 12, ellipsis: true, lineBreak: false }); x += widths[i]; });
      doc.y = y + 20;
    };
    drawHead();
    doc.font('Helvetica').fontSize(fontSize);
    let zebra = false;
    for (const r of rep.rows) {
      const texts = cols.map((c) => cell(c, r[c.key]));
      const h = Math.min(60, Math.max(...texts.map((t, i) => doc.heightOfString(t, { width: widths[i] - 6 }))) + 6);
      if (doc.y + h > doc.page.height - 36) { doc.addPage(); drawHead(); doc.font('Helvetica').fontSize(fontSize); }
      const y = doc.y; let x = 28;
      if (zebra) doc.rect(28, y, W, h).fill('#f1f6f7');
      doc.fillColor('#111');
      texts.forEach((t, i) => { doc.text(t, x + 3, y + 3, { width: widths[i] - 6, height: h - 4, ellipsis: true }); x += widths[i]; });
      doc.y = y + h; zebra = !zebra;
    }
    if (!rep.rows.length) doc.fillColor('#666').fontSize(10).text('No records for the selected filters.', 28, doc.y + 6);
    doc.end();
  });
}
