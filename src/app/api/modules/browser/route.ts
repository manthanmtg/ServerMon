import { z } from 'zod';
import { authorized, body, data, RequestError } from '@/app/api/modules/script-runner/_shared';
import { ChromiumMissing, installChromium } from '@/lib/browser/chromium';
import { browserManager } from '@/lib/browser/runtime';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const point = {
  x: z.number().min(0).lt(1280),
  y: z.number().min(0).lt(800),
};

async function getPage(id: string, username: string) {
  const session = browserManager.get(id, username);
  if (!session || session.page.isClosed()) {
    if (session) await browserManager.stop(id, username);
    throw new RequestError('Browser session has expired.', 404);
  }
  return session.page;
}

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('install') }).strict(),
  z.object({ action: z.literal('start'), compact: z.boolean().optional() }),
  z.object({ action: z.literal('stop'), id: z.string().uuid() }),
  z.object({ action: z.literal('navigate'), id: z.string().uuid(), url: z.string().max(2048) }),
  z.object({ action: z.enum(['back', 'forward', 'reload']), id: z.string().uuid() }),
  z.object({
    action: z.literal('click'),
    clickCount: z.number().int().min(1).max(3).default(1),
    id: z.string().uuid(),
    ...point,
  }),
  z.object({ action: z.literal('move'), id: z.string().uuid(), ...point }),
  z.object({ action: z.literal('drag'), id: z.string().uuid(), ...point, from: z.object(point) }),
  z.object({
    action: z.literal('scroll'),
    id: z.string().uuid(),
    ...point,
    deltaX: z.number().min(-1000).max(1000),
    deltaY: z.number().min(-1000).max(1000),
  }),
  z.object({ action: z.literal('key'), id: z.string().uuid(), key: z.string().min(1).max(50) }),
  z.object({ action: z.literal('text'), id: z.string().uuid(), text: z.string().max(4096) }),
]);

export function POST(request: Request) {
  return authorized(request, async ({ username }) => {
    const input = await body(request, schema);
    if (input.action === 'install') {
      try {
        await installChromium();
        return data({ ok: true });
      } catch {
        throw new RequestError(
          'Installation failed. Check outbound access, available disk space and cache permissions, or configure Chromium manually.',
          503
        );
      }
    }
    if (input.action === 'start') {
      try {
        const id = await browserManager.start(username);
        if (input.compact) {
          try {
            const page = await getPage(id, username);
            await page.setViewportSize({ width: 390, height: 680 });
          } catch {
            await browserManager.stop(id, username);
            throw new Error('Could not prepare the mobile viewport.');
          }
        }
        return data({ id }, 201);
      } catch (error) {
        if (error instanceof ChromiumMissing)
          return data({ error: error.message, code: 'CHROMIUM_MISSING' }, 503);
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
    const page = await getPage(input.id, username);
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
        try {
          await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 15000 });
        } catch {
          throw new RequestError(
            'Could not load the page. Check the address and the server’s network connection.',
            502
          );
        }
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
        // Each DOM click is sent separately. mouse.click({ clickCount: 2 }) would replay the first.
        await page.mouse.move(input.x, input.y);
        await page.mouse.down({ clickCount: input.clickCount });
        await page.mouse.up({ clickCount: input.clickCount });
        break;
      case 'move':
        await page.mouse.move(input.x, input.y);
        break;
      case 'drag':
        await page.mouse.move(input.from.x, input.from.y);
        await page.mouse.down();
        try {
          await page.mouse.move(input.x, input.y, { steps: 12 });
        } finally {
          await page.mouse.up();
        }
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
    const page = await getPage(id, username);
    const image = await page
      .screenshot({ type: 'jpeg', quality: 65, timeout: 5000, scale: 'css' })
      .catch(() => {
        if (page.isClosed()) throw new RequestError('Browser session has expired.', 404);
        throw new RequestError('Could not capture the browser view.', 503);
      });
    return data({
      image: image.toString('base64'),
      url: page.url(),
      viewport: page.viewportSize(),
    });
  });
}
