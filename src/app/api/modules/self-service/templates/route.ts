import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createLogger } from '@/lib/logger';
import { getSession } from '@/lib/session';
import { searchTemplates, getAllTemplates, toListItem } from '@/modules/self-service/templates';
import type { TemplateCategory } from '@/modules/self-service/types';

export const dynamic = 'force-dynamic';

const log = createLogger('api:self-service:templates');

const TemplateCategorySchema = z.enum([
  'service',
  'cli-tool',
  'development',
  'monitoring',
  'database',
]) satisfies z.ZodType<TemplateCategory>;

function isAdminSession(session: unknown): boolean {
  if (!session || typeof session !== 'object' || !('user' in session)) {
    return false;
  }
  const { user } = session;
  return Boolean(user && typeof user === 'object' && 'role' in user && user.role === 'admin');
}

export async function GET(request: NextRequest) {
  try {
    if (!isAdminSession(await getSession())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const query = searchParams.get('q') || undefined;
    const rawCategory = searchParams.get('category');
    let category: TemplateCategory | undefined;
    if (rawCategory) {
      const parsedCategory = TemplateCategorySchema.safeParse(rawCategory);
      if (!parsedCategory.success) {
        return NextResponse.json({ error: 'Invalid category' }, { status: 400 });
      }
      category = parsedCategory.data;
    }
    const tagsParam = searchParams.get('tags');
    const tags = tagsParam
      ? tagsParam
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
      : undefined;

    const hasFilters = query || category || (tags && tags.length > 0);

    const templates = hasFilters
      ? searchTemplates({
          query: query || undefined,
          category: category || undefined,
          tags: tags && tags.length > 0 ? tags : undefined,
        })
      : getAllTemplates();

    return NextResponse.json({
      templates: templates.map(toListItem),
      total: templates.length,
    });
  } catch (error) {
    log.error('Failed to list templates', error);
    return NextResponse.json({ error: 'Failed to list templates' }, { status: 500 });
  }
}
