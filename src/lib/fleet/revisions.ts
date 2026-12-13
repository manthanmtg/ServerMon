import type { INodeDTO } from '@/models/Node';
import { proxyConfig } from './proxyConfig';
import { isDeepStrictEqual } from 'node:util';
import { hashToml } from './toml';

export interface SaveRevisionInput {
  kind: 'frps' | 'frpc' | 'nginx';
  targetId?: string | null;
  structured: unknown;
  rendered: string;
  createdBy?: string;
}

export interface SaveRevisionResult {
  version: number;
  hash: string;
  diffFromPrevious?: string;
  id: string;
}

interface PreviousRevisionDoc {
  structured?: unknown;
  _id: unknown;
  version: number;
  rendered: string;
  hash: string;
}

export interface ConfigRevisionModelLike {
  findOne: (filter: Record<string, unknown>) => {
    sort: (s: Record<string, 1 | -1>) => {
      lean: () => Promise<PreviousRevisionDoc | null>;
    };
  };
  create: (doc: Record<string, unknown>) => Promise<{ _id: unknown }>;
}

// Compare only the fields an FRPC apply or rollback can restore. Node saves
// include a full document while public route saves send just the config.
function frpcSnapshot(value: unknown) {
  const source = (value ?? {}) as Partial<Pick<INodeDTO, 'slug' | 'frpcConfig' | 'proxyRules'>>;
  // Materialize Mongoose subdocuments as plain values, without serializing
  // credentials, metrics or command queues from full node documents.
  const { slug, frpcConfig, proxyRules } = source;
  const transport =
    frpcConfig && (JSON.parse(JSON.stringify(frpcConfig)) as INodeDTO['frpcConfig']);
  // Mongoose omits empty nested objects in toObject(), but not in a route's
  // direct subdocument. Both representations mean no advanced settings.
  if (transport) transport.advanced ??= {};
  return {
    slug,
    frpcConfig: transport,
    proxyRules: Array.isArray(proxyRules) ? Array.from(proxyRules, proxyConfig) : undefined,
  };
}

function describeFrpcChange(
  before: ReturnType<typeof frpcSnapshot>,
  after: ReturnType<typeof frpcSnapshot>
) {
  const lines = ['Rendered FRP configuration unchanged.'];
  if (!isDeepStrictEqual(before.proxyRules, after.proxyRules)) {
    const describe = (rules: typeof before.proxyRules) =>
      rules?.map((rule) => JSON.stringify(rule)).join('\n') || '(no saved rules)';
    lines.push(diffLines(describe(before.proxyRules), describe(after.proxyRules)).trimEnd());
  }
  if (!isDeepStrictEqual(before.frpcConfig, after.frpcConfig))
    lines.push('Transport settings changed.');
  if (before.slug !== after.slug) lines.push('Node slug changed.');
  return lines.join('\n');
}

export async function saveRevision(
  ConfigRevision: ConfigRevisionModelLike,
  input: SaveRevisionInput
): Promise<SaveRevisionResult> {
  const filter: Record<string, unknown> = { kind: input.kind };
  if (input.targetId !== undefined) filter.targetId = input.targetId;

  const previous = await ConfigRevision.findOne(filter).sort({ version: -1 }).lean();

  const hash = hashToml(input.rendered);

  const snapshot = input.kind === 'frpc' ? frpcSnapshot(input.structured) : undefined;
  const previousSnapshot = snapshot && previous ? frpcSnapshot(previous.structured) : undefined;
  const identicalText = previous?.rendered === input.rendered;
  if (previous && identicalText && isDeepStrictEqual(previousSnapshot, snapshot)) {
    return {
      version: previous.version,
      hash: previous.hash,
      id: String(previous._id),
    };
  }

  const version = previous ? previous.version + 1 : 1;
  const diffFromPrevious = !previous
    ? undefined
    : identicalText && previousSnapshot && snapshot
      ? describeFrpcChange(previousSnapshot, snapshot)
      : diffLines(previous.rendered, input.rendered);

  const doc = {
    kind: input.kind,
    targetId: input.targetId ?? undefined,
    version,
    hash,
    rendered: input.rendered,
    structured: snapshot ?? input.structured,
    createdBy: input.createdBy,
    diffFromPrevious,
  };

  const created = await ConfigRevision.create(doc);

  return {
    version,
    hash,
    diffFromPrevious,
    id: String(created._id),
  };
}

/**
 * Simple line-by-line diff. Produces a unified-ish output where removed lines
 * (present in `a` but not `b`) are prefixed `-` and added lines (present in
 * `b` but not `a`) are prefixed `+`. Uses longest-common-subsequence alignment
 * so interleaved edits are emitted in reasonable order.
 */
export function diffLines(a: string, b: string): string {
  const aLines = a === '' ? [] : a.split('\n');
  const bLines = b === '' ? [] : b.split('\n');

  // Trim trailing empty line produced by a trailing newline for cleaner output.
  if (aLines.length && aLines[aLines.length - 1] === '') aLines.pop();
  if (bLines.length && bLines[bLines.length - 1] === '') bLines.pop();

  const m = aLines.length;
  const n = bLines.length;

  // LCS dp table.
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (aLines[i] === bLines[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (aLines[i] === bLines[j]) {
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push(`-${aLines[i]}`);
      i++;
    } else {
      out.push(`+${bLines[j]}`);
      j++;
    }
  }
  while (i < m) {
    out.push(`-${aLines[i]}`);
    i++;
  }
  while (j < n) {
    out.push(`+${bLines[j]}`);
    j++;
  }

  return out.length ? out.join('\n') + '\n' : '';
}
