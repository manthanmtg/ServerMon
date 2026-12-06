import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { prepareRootBrowser } from './root-launch';

describe.skipIf(process.platform !== 'linux' || process.getuid?.() !== 0)(
  'root browser launch',
  () => {
    it('sets HOME after switching users', async () => {
      const prepared = await prepareRootBrowser('/usr/bin/chromium');
      try {
        const wrapper = await readFile(prepared.wrapper, 'utf8');
        expect(wrapper).toContain(`-- /usr/bin/env HOME='${prepared.profile}'`);
      } finally {
        await prepared.cleanup();
      }
    });
  }
);
