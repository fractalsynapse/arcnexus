import { readFileSync } from 'node:fs';
import { serverEvent } from '../../../packages/foundation/src/server-events.js';
import { readServerEvents } from '../../../packages/foundation/src/index.js';
import { z } from 'zod';
import {
  configuredHostSchema,
  hostNoticeSchema,
  type ConfiguredHost,
  type HostAssignment,
  type HostNotice,
} from './host-assignment.js';
import { startHost } from './host-runtime.js';
import { stagedHost } from './host-workspace.js';
import { ReceiptHosts } from './receipt-hosts.js';

const identity = ({ project, revision }: Pick<HostNotice, 'project' | 'revision'>) =>
  project + '/' + revision;

/** Match only a project identity and revision approved on this machine. */
export async function serveAssignments(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
  file?: string,
) {
  const assigned = readAssignments(file);
  const captured = new Map<string, HostAssignment>();
  const parallel = new ReceiptHosts();
  try {
    await readServerEvents(body, async (frame) => {
      const target = assignmentNotice(frame);
      if (!target) return;
      const config = assigned.get(identity(target)) ?? assigned.get(target.project);
      if (!config) {
        console.error('No locally approved Host for ' + identity(target));
        return;
      }
      try {
        await launchAssignedHost(parallel, captured, config, target);
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
      }
    });
  } finally {
    parallel.close();
  }
}

function assignmentNotice(frame: string) {
  const { name, data } = serverEvent(frame);
  if (name !== 'assignment') return;
  if (!data) throw new Error('Platform returned an invalid assignment notice');
  return hostNoticeSchema.parse(JSON.parse(data) as unknown);
}

async function launchAssignedHost(
  receipts: ReceiptHosts,
  captured: Map<string, HostAssignment>,
  config: ConfiguredHost,
  target: HostNotice,
) {
  const pin = await captureHost(captured, config, target);
  if (target.id)
    return receipts.offer(
      pin,
      { ...target, id: target.id },
      (target.parallel && config.parallelCredentials) || [config.credentials],
    );
  const launched = await startHost({ ...pin, request: target.id }, 'stagingBranch' in config);
  console.log(JSON.stringify({ ...target, ...launched }));
}

async function captureHost(
  captured: Map<string, HostAssignment>,
  config: ConfiguredHost,
  target: HostNotice,
) {
  if (!('stagingBranch' in config)) {
    const { parallelCredentials: _parallelCredentials, ...pin } = config;
    return pin;
  }
  const previous = captured.get(target.project);
  if (previous?.revision === target.revision) return previous;
  const pin = await stagedHost(config, target.revision);
  captured.set(target.project, pin);
  return pin;
}

function readAssignments(file?: string) {
  const configured = file
    ? z.array(configuredHostSchema).parse(JSON.parse(readFileSync(file, 'utf8')) as unknown)
    : [];
  verifyCredentialPools(configured);
  const assigned = new Map(
    configured.map((config) => [
      'stagingBranch' in config ? config.project : identity(config),
      config,
    ]),
  );
  if (assigned.size !== configured.length) throw new Error('Duplicate local Host assignment');
  return assigned;
}

function verifyCredentialPools(configured: ConfiguredHost[]) {
  const serial = configured.map(({ credentials }) => credentials);
  const parallel = configured.flatMap(({ parallelCredentials }) => parallelCredentials ?? []);
  for (const [index, path] of parallel.entries()) {
    if ([...serial, ...parallel.slice(0, index)].some((other) => overlaps(path, other)))
      throw new Error('Parallel credential homes must be distinct private directories');
  }
}

function overlaps(path: string, other: string) {
  return path === other || path.startsWith(other + '/') || other.startsWith(path + '/');
}
