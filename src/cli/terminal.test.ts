import { describe, expect, it } from 'vitest';
import { renderResult } from './terminal';

describe('CLI table rendering', () => {
  it('renders bordered tables and strips control characters from remote data', () => {
    const result = renderResult([{ node: '主要ノード', state: '\u001b[2Jonline' }], 60);
    expect(result).toContain('┌');
    expect(result).toContain('主要ノード');
    expect(result).toContain('online');
    expect(result).not.toContain('\u001b');
  });

  it('wraps long cells and uses field tables for wide rows in narrow terminals', () => {
    const rows = [
      {
        name: 'nightly-check',
        reason: 'Some longer text for a narrow console',
        status: 'running',
        id: 'abcd',
      },
    ];
    const result = renderResult(rows, 36);
    expect(result).toContain('FIELD');
    expect(result).toContain('nightly-check');
    expect(result).toContain('narrow console');
    expect(result.split('\n').every((line) => line.length <= 36)).toBe(true);
  });
});
