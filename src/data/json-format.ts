/**
 * Git-friendly JSON: objects expand one key per line, arrays of primitives stay on one line,
 * and small flat objects (e.g. baseStats) stay inline. Upstream files ship minified on a
 * single line, which makes git diffs useless.
 */
export function formatJson(value: unknown): string {
  return format(value, '') + '\n';
}

const INLINE_OBJECT_MAX = 100;

function isPrimitive(value: unknown): boolean {
  return value === null || typeof value !== 'object';
}

function format(value: unknown, indent: string): string {
  if (isPrimitive(value)) return JSON.stringify(value);
  const inner = indent + '  ';

  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    if (value.every(isPrimitive)) return '[' + value.map((v) => JSON.stringify(v)).join(', ') + ']';
    return '[\n' + value.map((v) => inner + format(v, inner)).join(',\n') + '\n' + indent + ']';
  }

  const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return '{}';
  if (entries.every(([, v]) => isPrimitive(v))) {
    const inline = '{ ' + entries.map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(', ') + ' }';
    if (inline.length <= INLINE_OBJECT_MAX) return inline;
  }
  return (
    '{\n' +
    entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${format(v, inner)}`).join(',\n') +
    '\n' +
    indent +
    '}'
  );
}
