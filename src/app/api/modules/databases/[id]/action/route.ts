import { manage } from '@/lib/databases/management';
export const dynamic = 'force-dynamic';
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return manage(request, 'action', (await params).id);
}
