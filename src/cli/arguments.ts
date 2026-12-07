import { createReadStream } from 'node:fs';
import { parseArgs } from 'node:util';
import { CLI_INPUT_LIMIT, CliError, findCliAction, parseCliInput } from '../lib/cli/contract';

const options = {
  context: { type: 'string' },
  format: { type: 'string' },
  server: { type: 'string' },
  'token-stdin': { type: 'boolean' },
  input: { type: 'string' },
  filter: { type: 'string', multiple: true },
  limit: { type: 'string' },
  cursor: { type: 'string' },
  yes: { type: 'boolean', short: 'y' },
  title: { type: 'string' },
  folder: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const;

export function parseCliArguments(args: string[]) {
  // Node's parser accepts KEY=VALUE. Normalize the two-word LifeOS spelling too.
  const normalized: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--') {
      normalized.push(...args.slice(index));
      break;
    }
    const key = args[index + 1];
    const value = args[index + 2];
    if (
      arg === '--filter' &&
      key &&
      !key.startsWith('-') &&
      !key.includes('=') &&
      value &&
      !value.startsWith('-')
    ) {
      normalized.push('--filter=' + key + '=' + value);
      index += 2;
    } else {
      normalized.push(arg);
    }
  }
  try {
    const result = parseArgs({ args: normalized, options, allowPositionals: true, tokens: true });
    const seen = new Set<string>();
    for (const token of result.tokens) {
      if (token.kind !== 'option' || token.name === 'filter') continue;
      if (seen.has(token.name))
        throw new CliError('INVALID_INPUT', 'An option was supplied more than once.');
      seen.add(token.name);
    }
    return result;
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError('INVALID_INPUT', 'Invalid command line. Run servermon --help.');
  }
}

export type CliArgs = ReturnType<typeof parseCliArguments>;

export function checkOptions(args: CliArgs, allowed: readonly string[]) {
  const globalOptions = ['context', 'format', 'help'];
  for (const option of Object.keys(args.values)) {
    if (!globalOptions.includes(option) && !allowed.includes(option)) {
      throw new CliError(
        'INVALID_INPUT',
        'Option --' + option + ' is unavailable for this command.'
      );
    }
  }
}

export async function readCliText(stream: AsyncIterable<Buffer | Uint8Array>, limit: number) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.byteLength;
    if (size > limit) throw new CliError('INPUT_TOO_LARGE', 'Input exceeds the size limit.');
    chunks.push(chunk);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
}

export async function buildCliInput(
  args: CliArgs,
  resource: string,
  action: string,
  identifier?: string
) {
  const descriptor = findCliAction(resource, action);
  const { schema } = descriptor;
  const options = args.values;
  if (options.input !== undefined) {
    if (
      identifier !== undefined ||
      options.filter ||
      options.limit !== undefined ||
      options.cursor !== undefined ||
      options.title !== undefined ||
      options.folder !== undefined
    ) {
      throw new CliError('INVALID_INPUT', 'Use --input as the complete action input.');
    }
    try {
      const stream = options.input === '-' ? process.stdin : createReadStream(options.input);
      const raw: unknown = JSON.parse(await readCliText(stream, CLI_INPUT_LIMIT));
      return parseCliInput(schema, raw);
    } catch (error) {
      if (error instanceof CliError) throw error;
      throw new CliError('INVALID_INPUT', 'Could not read a UTF-8 JSON object from --input.');
    }
  }

  const body: Record<string, unknown> = {};
  if (identifier !== undefined) {
    if (!('idField' in descriptor)) {
      throw new CliError('INVALID_INPUT', 'This action does not accept a positional identifier.');
    }
    body[descriptor.idField] = identifier;
  }
  if (options.limit !== undefined) body.limit = Number(options.limit);
  if (options.cursor !== undefined) body.cursor = options.cursor;
  if (options.yes) body.confirm = true;
  if (options.title !== undefined) body.title = options.title;
  if (options.folder !== undefined) body.folder = options.folder;
  const filters: readonly string[] = 'filters' in descriptor ? descriptor.filters : [];
  for (const entry of options.filter ?? []) {
    const separator = entry.indexOf('=');
    const key = entry.slice(0, separator);
    if (separator < 1 || !filters.includes(key) || Object.hasOwn(body, key)) {
      throw new CliError(
        'INVALID_INPUT',
        'Use each declared filter once. Run servermon describe RESOURCE list.'
      );
    }
    body[key] = entry.slice(separator + 1);
  }
  return parseCliInput(schema, body);
}
