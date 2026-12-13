import { gateway } from '@/lib/llm/gateway';
export const dynamic = 'force-dynamic';
export async function GET(
  req: Request,
  ctx: { params: Promise<{ slug: string; path: string[] }> }
) {
  const { slug, path } = await ctx.params;
  return gateway(req, slug, path.join('/'));
}
export const POST = GET;
