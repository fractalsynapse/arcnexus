import { z } from 'zod';

const request = z.union([
  z.strictObject({ action: z.literal('index') }),
  z.strictObject({
    action: z.string().refine((name) => name !== 'index'),
    exec: z.string().regex(/\S/),
  }),
]);

export type ParserAdapter = (source: string) => Promise<unknown>;

/** Bind trusted parser adapters once per activation. Discovery never returns mutable grants. */
export function parserEndpoint(index: object, adapters: ReadonlyMap<string, ParserAdapter>) {
  const parsers = new Map(adapters);
  const discovery = structuredClone({ ...index, parsers: [...parsers.keys()] });
  return async (input: unknown) => {
    const call = request.parse(input);
    if (!('exec' in call)) return structuredClone(discovery);
    const parse = parsers.get(call.action);
    if (!parse) throw new Error('Parser unavailable: ' + call.action);
    if (call.exec.includes('\0')) throw new Error('Invalid null character');
    return parse(call.exec);
  };
}
