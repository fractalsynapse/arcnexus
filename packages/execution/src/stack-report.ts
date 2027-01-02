import { z } from 'zod';

export function stackReport(output: string, status: number, nonce?: string) {
  const parts = output.split('\nArcNexus command exit ');
  if (parts.length !== 2) return;
  const [line] = parts[1]!.split('\n');
  const [id, code, ...extra] = line!.split(' ');
  if (
    extra.length ||
    code !== String(status) ||
    (!nonce && parts[1] !== line + '\n') ||
    !z.uuidv4().safeParse(id).success ||
    (nonce && id !== nonce)
  )
    return;
  return parts[0];
}
