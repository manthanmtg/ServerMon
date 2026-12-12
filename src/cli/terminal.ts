import Table from 'cli-table3';
import { z } from 'zod';

const record = z.record(z.string(), z.unknown());

export function escapeText(text: string) {
  return Array.from(text, (char) => {
    const code = char.charCodeAt(0);
    return code < 32 || (code >= 127 && code <= 159) ? ' ' : char;
  }).join('');
}

export function escapeMultilineText(text: string, { preserveTabs = false } = {}) {
  const normalized = text.replaceAll('\r\n', '\n').replaceAll('\r', ' ');
  return Array.from(normalized, (char) => {
    if (char === '\n' || (preserveTabs && char === '\t')) return char;
    const code = char.charCodeAt(0);
    return code < 32 || (code >= 127 && code <= 159) ? ' ' : char;
  }).join('');
}

function renderValue(value: unknown) {
  if (value === null || value === undefined) return '—';
  return escapeText(typeof value === 'object' ? JSON.stringify(value) : String(value));
}

function table(head: string[], rows: string[][], colWidths: number[] = []) {
  const output = new Table({
    head,
    colWidths,
    wordWrap: true,
    wrapOnWordBoundary: false,
    style: { head: [], border: [], compact: true },
  });
  for (const row of rows) output.push(row);
  return output.toString();
}

function fields(row: Record<string, unknown>, width: number) {
  const rows = Object.entries(row).map(([key, value]) => [escapeText(key), renderValue(value)]);
  if (!rows.length) return '(no fields)';
  const labels = ['FIELD', 'VALUE'];
  const output = table(labels, rows);
  if (output.indexOf('\n') <= width) return output;
  const fieldWidth = Math.min(22, Math.floor(width / 3));
  return table(labels, rows, [fieldWidth, width - fieldWidth - 3]);
}

export function renderResult(data: unknown, columns = process.stdout.columns ?? 100) {
  const width = Math.max(columns, 24);
  if (!Array.isArray(data)) return fields(record.parse(data), width) + '\n';
  if (!data.length) return '(no results)\n';

  const rows = data.map((row) => record.parse(row));
  const keys = Object.keys(rows[0]);
  const colWidth = Math.floor((width - keys.length - 1) / keys.length);
  if (keys.length === 0 || colWidth < 12) {
    return rows.map((row) => fields(row, width)).join('\n\n') + '\n';
  }

  const labels = keys.map((key) => escapeText(key).toUpperCase());
  const values = rows.map((row) => keys.map((key) => renderValue(row[key])));
  const output = table(labels, values);
  return (
    (output.indexOf('\n') <= width
      ? output
      : table(
          labels,
          values,
          keys.map(() => colWidth)
        )) + '\n'
  );
}
