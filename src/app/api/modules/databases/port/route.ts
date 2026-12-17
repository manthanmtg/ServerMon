import { manage } from '@/lib/databases/management';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return manage(request, 'port');
}
