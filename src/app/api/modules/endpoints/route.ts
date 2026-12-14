import { NextRequest, NextResponse } from 'next/server';
import { createLogger } from '@/lib/logger';
import connectDB from '@/lib/db';
import { getSession } from '@/lib/session';
import { escapeRegExp, parsePagination } from '@/lib/utils';
import CustomEndpoint from '@/models/CustomEndpoint';

export const dynamic = 'force-dynamic';

const log = createLogger('api:endpoints');
const MAX_SEARCH_LENGTH = 200;

export async function GET(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await connectDB();

    const { searchParams } = new URL(req.url);
    const rawSearch = (searchParams.get('search') || '').trim().slice(0, MAX_SEARCH_LENGTH);
    const method = searchParams.get('method') || '';
    const type = searchParams.get('type') || '';
    const tag = searchParams.get('tag') || '';
    const enabled = searchParams.get('enabled');
    const { limit, offset } = parsePagination(searchParams, {
      defaultLimit: 100,
      maxLimit: 200,
    });

    const filter: Record<string, unknown> = {};

    if (rawSearch) {
      const safeSearch = escapeRegExp(rawSearch);
      filter.$or = [
        { name: { $regex: safeSearch, $options: 'i' } },
        { slug: { $regex: safeSearch, $options: 'i' } },
        { description: { $regex: safeSearch, $options: 'i' } },
      ];
    }

    if (method) filter.method = method.toUpperCase();
    if (type) filter.endpointType = type;
    if (tag) filter.tags = tag;
    if (enabled !== null && enabled !== '') filter.enabled = enabled === 'true';

    const [endpoints, total] = await Promise.all([
      CustomEndpoint.find(filter)
        .select('-tokens.hashedToken')
        .sort({ updatedAt: -1 })
        .skip(offset)
        .limit(limit)
        .lean(),
      CustomEndpoint.countDocuments(filter),
    ]);

    return NextResponse.json({ endpoints, total });
  } catch (error) {
    log.error('Failed to fetch endpoints', error);
    return NextResponse.json({ error: 'Failed to fetch endpoints' }, { status: 500 });
  }
}
