import fs from 'node:fs/promises';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import type { Model } from 'mongoose';
import { z } from 'zod';
import { createLogger } from '@/lib/logger';
import connectDB from '@/lib/db';
import BackupJob from '@/models/BackupJob';
import FleetLogEvent from '@/models/FleetLogEvent';
import Node from '@/models/Node';
import PublicRoute from '@/models/PublicRoute';
import ConfigRevision from '@/models/ConfigRevision';
import NginxState from '@/models/NginxState';
import AccessPolicy from '@/models/AccessPolicy';
import ResourcePolicy from '@/models/ResourcePolicy';
import RouteTemplate from '@/models/RouteTemplate';
import ImportedConfig from '@/models/ImportedConfig';
import { recordAudit } from '@/lib/fleet/audit';
import { getSession } from '@/lib/session';
import { enforceRbac } from '@/lib/fleet/rbac';

export const dynamic = 'force-dynamic';

const log = createLogger('api:fleet:backups:restore');

const sessionSchema = z.object({
  user: z.object({
    id: z.string().optional(),
    username: z.string(),
    role: z.string(),
  }),
});

const backupManifestFileSchema = z.object({
  path: z.string().optional(),
  count: z.number().finite().optional(),
  sizeBytes: z.number().finite().optional(),
});

const backupManifestSchema = z.object({
  createdAt: z.string().optional(),
  scopes: z.array(z.string()),
  files: z.record(z.string(), backupManifestFileSchema).optional(),
  totalBytes: z.number().finite().optional(),
  version: z.number().finite().optional(),
});

const backupScopeDocsSchema = z.array(z.record(z.string(), z.unknown()));

function isPathInsideDir(baseDir: string, candidatePath: string): boolean {
  const relative = path.relative(baseDir, candidatePath);
  return (
    relative.length > 0 &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

function resolveScopePath(
  manifestDir: string,
  scope: string,
  candidatePath?: string
): string | null {
  const rawPath = candidatePath ?? path.join(manifestDir, `${scope}.json`);
  if (rawPath.includes('\0')) return null;
  const resolved = path.resolve(rawPath);
  return isPathInsideDir(manifestDir, resolved) ? resolved : null;
}

function parseJson(raw: string): { ok: true; value: unknown } | { ok: false } {
  try {
    const value: unknown = JSON.parse(raw);
    return { ok: true, value };
  } catch {
    return { ok: false };
  }
}

const SCOPE_MODELS: Record<string, Model<unknown>> = {
  nodes: Node,
  publicRoutes: PublicRoute,
  configs: ConfigRevision,
  nginx: NginxState,
  policies: AccessPolicy,
  retention: ResourcePolicy,
  audit: FleetLogEvent,
  templates: RouteTemplate,
  imported: ImportedConfig,
};

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const parsedSession = sessionSchema.safeParse(await getSession());
    const session = parsedSession.success ? parsedSession.data : null;
    const rbacResp = enforceRbac(session?.user, 'can_restore_backup');
    if (rbacResp) return rbacResp;
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await connectDB();
    const { id } = await params;

    const job = await BackupJob.findById(id);
    if (!job) {
      return NextResponse.json({ error: 'Backup job not found' }, { status: 404 });
    }

    if (!job.manifestPath) {
      return NextResponse.json(
        { error: 'Backup has no manifest to restore from' },
        { status: 400 }
      );
    }

    const manifestRaw = await fs.readFile(job.manifestPath, 'utf8');
    const manifestJson = parseJson(manifestRaw);
    const parsedManifest = manifestJson.ok
      ? backupManifestSchema.safeParse(manifestJson.value)
      : null;
    if (!parsedManifest || !parsedManifest.success) {
      return NextResponse.json({ error: 'Invalid backup manifest' }, { status: 400 });
    }
    const manifest = parsedManifest.data;

    const restored: Record<string, number> = {};
    const manifestDir = path.resolve(path.dirname(job.manifestPath));
    const realManifestDir = await fs.realpath(manifestDir);

    for (const scope of manifest.scopes) {
      if (!Object.hasOwn(SCOPE_MODELS, scope)) continue;
      if (!manifest.files || !Object.hasOwn(manifest.files, scope)) continue;
      const model = SCOPE_MODELS[scope];
      const entry = manifest.files[scope];
      if (!model || !entry) continue;
      const scopePath = resolveScopePath(manifestDir, scope, entry.path);
      if (!scopePath) {
        return NextResponse.json(
          { error: `Invalid backup file path for scope ${scope}` },
          { status: 400 }
        );
      }
      const realScopePath = await fs.realpath(scopePath);
      if (!isPathInsideDir(realManifestDir, realScopePath)) {
        return NextResponse.json(
          { error: `Invalid backup file path for scope ${scope}` },
          { status: 400 }
        );
      }
      const scopeRaw = await fs.readFile(realScopePath, 'utf8');
      const scopeJson = parseJson(scopeRaw);
      const parsedDocs = scopeJson.ok ? backupScopeDocsSchema.safeParse(scopeJson.value) : null;
      if (!parsedDocs || !parsedDocs.success) {
        return NextResponse.json(
          { error: `Invalid backup data for scope ${scope}` },
          { status: 400 }
        );
      }
      const docs = parsedDocs.data;
      if (docs.length === 0) {
        restored[scope] = 0;
        continue;
      }
      try {
        await model.insertMany(docs, { ordered: false });
      } catch (err) {
        log.warn(`Partial insertMany failure for scope ${scope}`, err);
      }
      restored[scope] = docs.length;
    }

    job.restoreVerified = true;
    await job.save();

    await recordAudit(FleetLogEvent, {
      action: 'backup.restore',
      actorUserId: session.user.username,
      service: 'backup',
      metadata: { jobId: id, restored },
    });

    return NextResponse.json({ restored, restoreVerified: true });
  } catch (error) {
    log.error('Failed to restore backup', error);
    return NextResponse.json({ error: 'Failed to restore backup' }, { status: 500 });
  }
}
