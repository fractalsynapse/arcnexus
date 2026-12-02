import { humanQuestionPrompt } from '../../../packages/architecture/src/browser.js';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  workflowAnswer,
  workflowReceipt,
  workflowRetry,
  workflowSelection,
  workflowSubmission,
  type WorkflowRequest,
} from '../../../packages/commands/src/index.js';
import { workflowReceipts, type Receipt } from '../../../packages/commands/src/browser.js';
import { readServerEvents, serverEvent } from '../../../packages/foundation/src/server-events.js';
import { platformRequest } from './platform-inspect.js';
import { projectSchema } from '../../../packages/catalog/src/index.js';
import { canonicalProjectRemote } from '../../../packages/collaboration/src/index.js';
import { readGit } from '../../../packages/foundation/src/index.js';
import type { RoundOutcome, TaskOutcome } from '../../../packages/workflow/src/index.js';
import { ask, finishTask, withInterrupt } from './task.js';

function command(verb: string, args: string[]) {
  const [receipt, gate] = args;
  if (verb === 'submit' && args.length === 1 && receipt) {
    const body = workflowSubmission.parse(JSON.parse(readFileSync(receipt, 'utf8')) as unknown);
    return { path: '', method: 'POST', body };
  }
  if (verb === 'receipts' && !args.length) return { path: '', method: 'GET' };
  if (args.length === 1 && ['receipt', 'cancel'].includes(verb)) {
    const { id } = workflowSelection.parse({ id: receipt });
    const read = verb === 'receipt';
    return { path: '/' + id + (read ? '' : '/' + verb), method: read ? 'GET' : 'POST' };
  }
  if (verb === 'retry' && receipt && args.length <= 2) {
    const { id, version } = workflowRetry.parse({ id: receipt, version: gate });
    return { path: '/' + id + '/retry', method: 'POST', body: version ? { version } : undefined };
  }
  if (verb === 'answer' && args.length === 2) {
    const { id, ...body } = workflowAnswer.parse({
      id: receipt,
      gate,
      answer: readFileSync(0, 'utf8'),
    });
    return { path: '/' + id + '/answer', method: 'POST', body };
  }
  throw new Error(
    'Use platform submit <request.json>, receipts, receipt <id>, follow <id>, timeline <execution> [cursor], cancel <id>, retry <id> [version], or answer <id> <gate> (answer via stdin)',
  );
}

/** Submit or inspect a durable hosted command using the same gateway as the web app. */
export async function runPlatformWorkflow(verb: string, args: string[], json: boolean) {
  if (verb === 'timeline' && args[0] && args.length <= 2) return timeline(args[0], args[1], json);
  if (verb === 'follow' && args.length === 1)
    return follow(workflowSelection.parse({ id: args[0] }).id, json);
  const { path, body, method } = command(verb, args);
  const value = await commandRequest(path, method, body);
  if (verb === 'receipts') {
    const list = workflowReceipts.parse(value);
    if (json) console.log(JSON.stringify(list, null, 2));
    else list.entries.forEach((receipt) => printReceipt(receipt, false));
  } else printReceipt(workflowReceipt.parse(value), json);
}

function printReceipt(receipt: Receipt, json: boolean, live = false) {
  if (json) console.log(JSON.stringify(receipt, null, live ? undefined : 2));
  else {
    console.log(receipt.id + ' · ' + receipt.state);
    if (receipt.execution) console.log('Execution ' + receipt.execution);
    if (receipt.retryable) console.log('Retry available');
    if (receipt.state === 'waiting' && receipt.gate)
      console.log(
        humanQuestionPrompt(receipt.gate.question, receipt.gate.details) +
          '\nGate ' +
          receipt.gate.id,
      );
    if (receipt.outcome) console.log(JSON.stringify(receipt.outcome, null, 2));
  }
}

async function follow(id: string, json: boolean) {
  await streamReceipt(id, (receipt) => {
    printReceipt(receipt, json, true);
    return receipt.state === 'finished';
  });
}

async function streamReceipt(
  id: string,
  stop: (receipt: Receipt) => boolean,
  signal?: AbortSignal,
) {
  const lifetime = new AbortController();
  const active = signal ? AbortSignal.any([lifetime.signal, signal]) : lifetime.signal;
  const response = await platformRequest('/commands/' + id, {
    headers: { accept: 'text/event-stream' },
    signal: active,
  });
  if (!response.ok || !response.body)
    throw new Error('Platform receipt stream unavailable (' + response.status + ')');
  let result: Receipt | undefined;
  try {
    await readServerEvents(response.body, (frame) => {
      const { name, data } = serverEvent(frame);
      if (name !== 'receipt' || !data || active.aborted) return;
      const receipt = workflowReceipt.parse(JSON.parse(data) as unknown);
      if (receipt.id !== id) throw new Error('Platform returned a different receipt');
      if (stop(receipt)) {
        result = receipt;
        lifetime.abort();
      }
    });
  } catch (error) {
    if (!lifetime.signal.aborted) throw error;
  }
  return result;
}

async function timeline(execution: string, cursor: string | undefined, json: boolean) {
  const query = cursor ? '?' + new URLSearchParams({ after: cursor }) : '';
  const response = await platformRequest(
    '/executions/' + encodeURIComponent(execution) + '/events' + query,
  );
  if (!response.ok)
    throw new Error('Platform execution timeline unavailable (' + response.status + ')');
  const value: unknown = await response.json();
  console.log(JSON.stringify(value, null, json ? undefined : 2));
}

async function commandRequest(path: string, method: string, body?: unknown, signal?: AbortSignal) {
  const response = await platformRequest('/commands' + path, {
    method,
    signal,
    ...(body !== undefined && {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  if (!response.ok)
    throw new Error('Platform workflow request unavailable (' + response.status + ')');
  return response.json() as Promise<unknown>;
}

/** Use the authoritative project receipt for ordinary CLI publishing commands when configured. */
export async function runCoordinatedWorkflow(input: WorkflowRequest, json: boolean) {
  await withInterrupt(async (signal) => {
    await verifySelectedProject(signal);
    const body = workflowSubmission.parse({ id: randomUUID(), request: input });
    const id = body.id;
    try {
      const submitted = workflowReceipt.parse(await commandRequest('', 'POST', body, signal));
      if (submitted.id !== id) throw new Error('Platform returned a different receipt');
      await finishReceipt(submitted, json, signal);
    } catch (error) {
      if (!signal.aborted) throw error;
      await commandRequest('/' + id + '/cancel', 'POST').catch(() => {});
      process.exitCode = 130;
    }
  });
}

async function verifySelectedProject(signal: AbortSignal) {
  const origin = readGit(process.cwd(), 'config', '--local', '--get', 'remote.origin.url').trim();
  const remote = canonicalProjectRemote(origin);
  const selected = await platformRequest('', { signal });
  if (!selected.ok) throw new Error('The selected coordinator project is unavailable');
  const project = projectSchema.parse(await selected.json());
  if (!remote || project.remote !== remote)
    throw new Error('The selected coordinator project differs from this checkout');
}

async function finishReceipt(initial: Receipt, json: boolean, signal: AbortSignal) {
  let current: Receipt | undefined = initial;
  do {
    if (current.state === 'finished') {
      if (!isWorkflowOutcome(current.outcome))
        throw new Error('The coordinator returned no terminal outcome');
      return finishTask(current.outcome, json, signal);
    }
    printReceipt(current, json, true);
    if (current.state === 'waiting' && current.gate) {
      const { question, details } = current.gate;
      const reply = await ask(humanQuestionPrompt(question, details), signal);
      if (reply === undefined) {
        process.exitCode = 1;
        return;
      }
      current = await answerReceipt(current.id, current.gate.id, reply, signal);
      continue;
    }
    current = await streamReceipt(
      current.id,
      (receipt) => receipt.state === 'waiting' || receipt.state === 'finished',
      signal,
    );
  } while (current);
  throw new Error('The coordinator stream ended before the next recorded outcome');
}

async function answerReceipt(id: string, gate: string, answer: string, signal: AbortSignal) {
  const body = workflowAnswer.parse({ id, gate, answer });
  const current = workflowReceipt.parse(
    await commandRequest(
      '/' + id + '/answer',
      'POST',
      { gate: body.gate, answer: body.answer },
      signal,
    ),
  );
  if (current.id !== id) throw new Error('Platform returned a different receipt');
  return current;
}

function isWorkflowOutcome(value: unknown): value is TaskOutcome | RoundOutcome {
  return (
    typeof value === 'object' && value !== null && 'kind' in value && typeof value.kind === 'string'
  );
}
