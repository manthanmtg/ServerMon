import type { AutoflowTemplate } from './types';

const token = /<([A-Z][A-Z0-9_]*)>/g;
export const MAX_PROMPT_LENGTH = 100_000;

export function templateFields(content: string): string[] {
  return [...new Set(Array.from(content.matchAll(token), (match) => match[1]))];
}

// Expand only tokens in the original template. Bound the output even when a long
// value is repeated thousands of times, and leave dollar signs in user input literal.
export function resolveTemplate({ content, variables }: AutoflowTemplate) {
  const fields = templateFields(content);
  const missing = fields.filter((field) => !variables[field]?.trim());
  let length = content.replace(token, '').length;
  const text = content.replace(token, (_match, field: string) => {
    const value = variables[field] ?? '';
    length += value.length;
    return length > MAX_PROMPT_LENGTH ? '' : value;
  });
  return { fields, missing, text: length > MAX_PROMPT_LENGTH ? null : text };
}
