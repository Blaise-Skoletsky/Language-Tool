// The small part of JSON Schema that both tools accept. Codex needs every
// property to be required and no others allowed, so `obj` always writes that.
export type Schema =
  | { type: 'string' | 'boolean' | 'number'; description?: string; enum?: string[] }
  | { type: 'array'; items: Schema; description?: string }
  | { type: 'object'; properties: Record<string, Schema>; required: string[]; additionalProperties: false };

export const str = (description?: string): Schema => ({ type: 'string', ...(description ? { description } : {}) });
export const bool = (description?: string): Schema => ({ type: 'boolean', ...(description ? { description } : {}) });
export const list = (items: Schema, description?: string): Schema => ({ type: 'array', items, ...(description ? { description } : {}) });
export const obj = (properties: Record<string, Schema>): Schema => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});

/** Returns the path of the first part that does not fit, or null when all of it does. */
export function mismatch(value: any, schema: Schema, path = 'reply'): string | null {
  if (schema.type === 'array') {
    if (!Array.isArray(value)) return path;
    for (let i = 0; i < value.length; i++) {
      const bad = mismatch(value[i], schema.items, `${path}[${i}]`);
      if (bad) return bad;
    }
    return null;
  }
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return path;
    for (const [k, s] of Object.entries(schema.properties)) {
      const bad = mismatch(value[k], s, `${path}.${k}`);
      if (bad) return bad;
    }
    return null;
  }
  if (typeof value !== schema.type) return path;
  return schema.enum && !schema.enum.includes(value) ? path : null;
}
