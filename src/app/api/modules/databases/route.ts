import { manage } from '@/lib/databases/management';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  return manage(request, 'list');
}
export async function POST(request: Request) {
  return manage(request, 'create');
}
