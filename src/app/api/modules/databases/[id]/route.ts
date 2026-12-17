import { manage } from '@/lib/databases/management';
export const dynamic = 'force-dynamic';
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return manage(request, 'detail', (await params).id);
}
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return manage(request, 'retire', (await params).id);
}
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return manage(request, 'configure', (await params).id);
}
