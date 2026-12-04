/** @vitest-environment node */
import { describe, expect, it } from 'vitest';
import { deployStatusBadge } from './status-badges';

describe('deployStatusBadge', () => {
  it('maps pending to a secondary badge', () => {
    expect(deployStatusBadge('pending')).toEqual({ label: 'Pending', variant: 'secondary' });
  });

  it('maps deploying to a secondary badge', () => {
    expect(deployStatusBadge('deploying')).toEqual({ label: 'Deploying…', variant: 'secondary' });
  });

  it('maps running to a success badge', () => {
    expect(deployStatusBadge('running')).toEqual({ label: 'Running', variant: 'success' });
  });

  it('maps failed to a destructive badge', () => {
    expect(deployStatusBadge('failed')).toEqual({ label: 'Deploy failed', variant: 'destructive' });
  });

  it('falls back to a placeholder for undefined', () => {
    expect(deployStatusBadge(undefined)).toEqual({ label: '—', variant: 'outline' });
  });
});
