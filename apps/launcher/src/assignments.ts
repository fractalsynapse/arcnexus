import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { readServerEvents } from '../../../packages/foundation/src/index.js';
import { hostAssignmentSchema, stagedHostSchema, type HostAssignment } from './host-assignment.js';
import { startHost } from './host-runtime.js';
import { stagedHost } from './host-workspace.js';

const notice = z.strictObject({
  project: z.uuid(),
  revision: hostAssignmentSchema.shape.revision,
});
const identity = ({ project, revision }: z.output<typeof notice>) => project + '/' + revision;

/** Match only a project identity and revision approved on this machine. */
export async function serveAssignments(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
  file?: string,
) {
  const assigned = readAssignments(file);
  const captured = new Map<string, HostAssignment>();
  await readServerEvents(body, async (frame) => {
    if (!/^event: assignment$/m.test(frame)) return;
    const content = /^data: (.+)$/m.exec(frame)?.[1];
    if (!content) throw new Error('Platform returned an invalid assignment notice');
    const target = notice.parse(JSON.parse(content) as unknown);
    const config = assigned.get(identity(target)) ?? assigned.get(target.project);
    if (!config) {
      console.error('No locally approved Host for ' + identity(target));
      return;
    }
    const previous = captured.get(target.project);
    const followsStaging = 'stagingBranch' in config;
    const pin = followsStaging
      ? previous?.revision === target.revision
        ? previous
        : await stagedHost(config, target.revision)
      : config;
    const launched = await startHost(pin, followsStaging);
    if (followsStaging) captured.set(target.project, pin);
    console.log(JSON.stringify({ ...target, ...launched }));
  });
}

function readAssignments(file?: string) {
  const configured = file
    ? z
        .array(z.union([hostAssignmentSchema, stagedHostSchema]))
        .parse(JSON.parse(readFileSync(file, 'utf8')) as unknown)
    : [];
  const assigned = new Map(
    configured.map((config) => [
      'stagingBranch' in config ? config.project : identity(config),
      config,
    ]),
  );
  if (assigned.size !== configured.length) throw new Error('Duplicate local Host assignment');
  return assigned;
}
