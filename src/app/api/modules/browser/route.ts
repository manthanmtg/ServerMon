import { z } from 'zod';
import { authorized, body, data, RequestError } from '@/app/api/modules/script-runner/_shared';
import { browserManager } from '@/lib/browser/runtime';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start') }),
  z.object({ action: z.literal('stop'), id: z.string().uuid() }),
  z.object({ action: z.literal('navigate'), id: z.string().uuid(), url: z.string().max(2048) }),
  z.object({ action: z.enum(['back', 'forward', 'reload']), id: z.string().uuid() }),
  z.object({
    action: z.literal('click'),
    id: z.string().uuid(),
    x: z.number().min(0).max(1280),
    y: z.number().min(0).max(800),
  }),
  z.object({
    action: z.literal('scroll'),
    id: z.string().uuid(),
    x: z.number().min(0).max(1280),
    y: z.number().min(0).max(800),
    deltaX: z.number().min(-1000).max(1000),
    deltaY: z.number().min(-1000).max(1000),
  }),
  z.object({ action: z.literal('key'), id: z.string().uuid(), key: z.string().min(1).max(50) }),
  z.object({ action: z.literal('text'), id: z.string().uuid(), text: z.string().max(4096) }),
]);

export function POST(request: Request) {
  return authorized(request, async ({ username }) => {
    const input = await body(request, schema);
    if (input.action === 'start') {
      try {
        return data({ id: await browserManager.start(username) }, 201);
      } catch (error) {
        throw new RequestError(
          error instanceof Error ? error.message : 'Could not start Chromium.',
          503
        );
      }
    }
    if (input.action === 'stop') {
      await browserManager.stop(input.id, username);
      return data({ ok: true });
    }
    const session = browserManager.get(input.id, username);
    if (!session) throw new RequestError('Browser session has expired.', 404);
    const page = session.page;
    switch (input.action) {
      case 'navigate': {
        let url: URL;
        try {
          url = new URL(input.url.includes('://') ? input.url : `https://${input.url}`);
        } catch {
          throw new RequestError('Enter a valid web address.');
        }
        if (!['http:', 'https:'].includes(url.protocol))
          throw new RequestError('Only HTTP and HTTPS addresses are supported.');
        await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 15000 });
        break;
      }
      case 'back':
        await page.goBack({ waitUntil: 'domcontentloaded', timeout: 15000 });
        break;
      case 'forward':
        await page.goForward({ waitUntil: 'domcontentloaded', timeout: 15000 });
        break;
      case 'reload':
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 });
        break;
      case 'click':
        await page.mouse.click(input.x, input.y);
        break;
      case 'scroll':
        await page.mouse.move(input.x, input.y);
        await page.mouse.wheel(input.deltaX, input.deltaY);
        break;
      case 'key':
        await page.keyboard.press(input.key);
        break;
      case 'text':
        await page.keyboard.insertText(input.text);
        break;
    }
    return data({ ok: true });
  });
}

export function GET(request: Request) {
  return authorized(request, async ({ username }) => {
    const id = new URL(request.url).searchParams.get('id') ?? '';
    const session = browserManager.get(id, username);
    if (!session) throw new RequestError('Browser session has expired.', 404);
    const image = await session.page.screenshot({ type: 'jpeg', quality: 65, timeout: 5000 });
    return data({ image: image.toString('base64'), url: session.page.url() });
  });
}
