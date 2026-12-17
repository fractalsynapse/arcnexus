import { z } from 'zod';

const request = z
  .strictObject({ action: z.string(), exec: z.string().regex(/\S/).optional() })
  .refine(
    (input) =>
      input.action === 'index' ? !Object.hasOwn(input, 'exec') : typeof input.exec === 'string',
    'Only parser actions require exec',
  );
const { properties, required, additionalProperties } = z.toJSONSchema(request, {
  target: 'draft-7',
});
export const parserSchema: Record<string, unknown> = {
  type: 'object' as const,
  properties,
  required,
  additionalProperties,
};

export type ParserAdapter = (source: string) => Promise<unknown>;

/** Bind trusted parser adapters once per activation. Discovery never returns mutable grants. */
export function parserEndpoint(index: object, adapters: ReadonlyMap<string, ParserAdapter>) {
  const parsers = new Map(adapters);
  const discovery = structuredClone({ ...index, parsers: [...parsers.keys()] });
  return async (input: unknown) => {
    const call = request.parse(input);
    if (call.exec === undefined) return structuredClone(discovery);
    const parse = parsers.get(call.action);
    if (!parse) {
      const actions = ['index', ...discovery.parsers].join(', ');
      throw new Error(`Parser unavailable: ${call.action}. Available actions: ${actions}`);
    }
    if (call.exec.includes('\0')) throw new Error('Invalid null character');
    return parse(call.exec);
  };
}
