import { readFileSync } from 'node:fs';
import {
  workflowAnswer,
  workflowReceipt,
  workflowSelection,
  workflowSubmission,
} from '../../../packages/commands/src/index.js';
import { workflowReceipts, type Receipt } from '../../../packages/commands/src/browser.js';
import { readServerEvents, serverEvent } from '../../../packages/foundation/src/server-events.js';
import { platformRequest } from './platform-inspect.js';

function command(verb: string, args: string[]) {
  const [receipt, gate] = args;
  if (verb === 'submit' && args.length === 1 && receipt) {
    const body = workflowSubmission.parse(JSON.parse(readFileSync(receipt, 'utf8')) as unknown);
    return { path: '', method: 'POST', body };
  }
  if (verb === 'receipts' && !args.length) return { path: '', method: 'GET' };
  if (args.length === 1 && ['receipt', 'cancel', 'retry'].includes(verb)) {
    const { id } = workflowSelection.parse({ id: receipt });
    const read = verb === 'receipt';
    return { path: '/' + id + (read ? '' : '/' + verb), method: read ? 'GET' : 'POST' };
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
    'Use platform submit <request.json>, receipts, receipt <id>, follow <id>, timeline <execution> [cursor], cancel <id>, retry <id>, or answer <id> <gate> (answer via stdin)',
  );
}

/** Submit or inspect a durable hosted command using the same gateway as the web app. */
export async function runPlatformWorkflow(verb: string, args: string[], json: boolean) {
  if (verb === 'timeline' && args[0] && args.length <= 2) return timeline(args[0], args[1], json);
  if (verb === 'follow' && args.length === 1)
    return follow(workflowSelection.parse({ id: args[0] }).id, json);
  const { path, body, method } = command(verb, args);
  const response = await platformRequest('/commands' + path, {
    method,
    ...(body && {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  if (!response.ok)
    throw new Error('Platform workflow request unavailable (' + response.status + ')');
  const value: unknown = await response.json();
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
    if (receipt.state === 'waiting' && receipt.gate)
      console.log(receipt.gate.question + '\nGate ' + receipt.gate.id);
    if (receipt.outcome) console.log(JSON.stringify(receipt.outcome, null, 2));
  }
}

async function follow(id: string, json: boolean) {
  const lifetime = new AbortController();
  const response = await platformRequest('/commands/' + id, {
    headers: { accept: 'text/event-stream' },
    signal: lifetime.signal,
  });
  if (!response.ok || !response.body)
    throw new Error('Platform receipt stream unavailable (' + response.status + ')');
  try {
    await readServerEvents(response.body, (frame) => {
      const { name, data } = serverEvent(frame);
      if (name !== 'receipt' || !data || lifetime.signal.aborted) return;
      const receipt = workflowReceipt.parse(JSON.parse(data) as unknown);
      if (receipt.id !== id) throw new Error('Platform returned a different receipt');
      printReceipt(receipt, json, true);
      if (receipt.state === 'finished') lifetime.abort();
    });
  } catch (error) {
    if (!lifetime.signal.aborted) throw error;
  }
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
