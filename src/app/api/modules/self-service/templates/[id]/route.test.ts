import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/session', () => ({ getSession: vi.fn() }));
vi.mock('@/modules/self-service/templates', () => ({ getTemplateById: vi.fn() }));
vi.mock('@/modules/self-service/engine/provisioner', () => ({ runDetection: vi.fn() }));

import { getSession } from '@/lib/session';
import { getTemplateById } from '@/modules/self-service/templates';
import { runDetection } from '@/modules/self-service/engine/provisioner';
import { GET } from './route';

describe('self-service template detail authorization', () => {
  beforeEach(() => vi.clearAllMocks());

  it('rejects unauthenticated requests before looking up or detecting a template', async () => {
    vi.mocked(getSession).mockResolvedValue(null);
    const response = await GET(
      new NextRequest('http://localhost/api/modules/self-service/templates/example'),
      {
        params: Promise.resolve({ id: 'example' }),
      }
    );
    expect(response.status).toBe(401);
    expect(getTemplateById).not.toHaveBeenCalled();
    expect(runDetection).not.toHaveBeenCalled();
  });
});
