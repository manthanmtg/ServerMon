/** @vitest-environment node */
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/db', () => ({ default: async () => undefined }));
import WahaInstance from '@/models/WahaInstance';
import type { DockerCommandRunner } from './docker-enrichment';
import {
  createWahaInstance,
  deleteWahaInstance,
  listWahaInstances,
  updateWahaInstance,
} from './service';

// Mirrors src/lib/apps/auto-update.integration.test.ts: the whole suite is
// gated on an explicit localhost disposable database URI so the default
// `pnpm test` run skips cleanly (0 failures) without a real MongoDB.
const uri = process.env.WAHA_TEST_MONGO_URI;
describe.skipIf(!uri)('WAHA instance service against real MongoDB', () => {
  beforeAll(async () => {
    if (
      !uri ||
      !/^mongodb:\/\/(127\.0\.0\.1|localhost):\d+\/servermon_waha_[a-z_]+_test$/.test(uri)
    )
      throw new Error(
        'Only an explicit localhost disposable servermon_waha_*_test database is permitted'
      );
    await mongoose.connect(uri);
    // init() awaits index builds; syncIndexes() additionally guarantees the
    // unique slug index exists even in a reused/disposable test database.
    await WahaInstance.init();
    await mongoose.connection.syncIndexes();
  });
  beforeEach(async () => {
    await WahaInstance.deleteMany({});
  });
  afterAll(async () => {
    await mongoose.disconnect();
  });

  it('create → list (masked DTO, no raw key) → update → delete round-trips through the real model', async () => {
    const created = await createWahaInstance({
      mode: 'connect',
      name: 'Primary WAHA',
      baseUrl: 'http://127.0.0.1:3000',
      apiKey: 'secret-key-4321',
    });
    // Slug generated from the sanitized name, unique in the real collection.
    expect(created.slug).toBe('primary-waha');
    expect(created.apiKeyMasked).toBe('••••4321');
    expect(created).not.toHaveProperty('apiKey');

    const listed = await listWahaInstances();
    expect(listed).toHaveLength(1);
    expect(listed[0].id).toBe(created.id);
    expect(listed[0].apiKeyMasked).toBe('••••4321');
    expect(listed[0]).not.toHaveProperty('apiKey');

    const updated = await updateWahaInstance(created.id, {
      name: 'Renamed WAHA',
      notes: null,
      containerName: null,
    });
    expect(updated.name).toBe('Renamed WAHA');
    expect(updated.slug).toBe('primary-waha');
    expect(updated.notes).toBeUndefined();
    expect(updated.containerName).toBeUndefined();

    await deleteWahaInstance(created.id);
    expect(await WahaInstance.findById(created.id)).toBeNull();
  });

  it('deletes a managed instance via the docker runner stub without touching real docker', async () => {
    const created = await createWahaInstance({
      mode: 'deploy',
      name: 'Managed WAHA',
      port: 3001,
    });
    expect(created.deployment?.managed).toBe(true);
    expect(created.apiKey).toMatch(/^[a-f0-9]{48}$/);

    const run = vi.fn().mockResolvedValue({ code: 0, output: '' });
    const runner: DockerCommandRunner = { run };
    const result = await deleteWahaInstance(created.id, runner);
    expect(run).toHaveBeenCalledWith(['rm', '-f', '--', 'servermon-waha-managed-waha']);
    expect(result.message).toContain('servermon-waha-managed-waha');
    expect(await WahaInstance.findById(created.id)).toBeNull();
  });

  it('rejects a doc with an invalid slug (mongoose match validation)', async () => {
    await expect(
      WahaInstance.create({
        name: 'Bad',
        slug: 'Bad Slug!',
        baseUrl: 'http://127.0.0.1:3000',
        apiKey: 'k',
      })
    ).rejects.toThrow(/slug/i);
  });

  it('rejects a duplicate slug with the E11000 unique index error', async () => {
    const base = {
      name: 'First',
      slug: 'dupe-slug',
      baseUrl: 'http://127.0.0.1:3000',
      apiKey: 'k',
    };
    await WahaInstance.create(base);
    // The unique index (synced in beforeAll) is the backstop for the
    // check-then-insert race in uniqueWahaSlug.
    await expect(WahaInstance.create({ ...base, name: 'Second' })).rejects.toThrow(/E11000/);
  });
});
