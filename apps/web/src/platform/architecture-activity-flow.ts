import { isMap, isScalar, isSeq, YAMLMap, YAMLSeq, type Document, type Scalar } from 'yaml';
import type { ComponentActivityFlow } from '../../../../packages/architecture/src/browser.js';

export type ActivityParticipation =
  Exclude<keyof ComponentActivityFlow, 'compatibility'> | 'project';

/** Move the captured YAML scalar between memberships, preserving its comments. */
export function changeActivityParticipation(
  document: Document.Parsed,
  id: string,
  to: ActivityParticipation,
) {
  const original = document.get('activityFlow', true);
  const flow = isMap(original) ? (original.clone() as YAMLMap) : new YAMLMap();
  const lists = {
    sequence: flowSequence(flow, 'sequence'),
    requested: flowSequence(flow, 'requested'),
  };
  let entry: Scalar = document.createNode(id);
  for (const list of Object.values(lists)) {
    list.items = list.items.filter((item) => {
      if (!isScalar(item) || item.value !== id) return true;
      entry = item;
      return false;
    });
  }
  if (to !== 'project') lists[to].add(entry);
  const compatibility = flow.get('compatibility', true);
  if (to !== 'sequence' && isSeq(compatibility)) {
    compatibility.items = compatibility.items.filter(
      (item) => !isScalar(item) || item.value !== id,
    );
    if (!compatibility.items.length) flow.delete('compatibility');
  }
  return flow;
}

function flowSequence(flow: YAMLMap, key: keyof ComponentActivityFlow) {
  const current = flow.get(key, true);
  if (isSeq(current)) return current;
  const sequence = new YAMLSeq();
  flow.set(key, sequence);
  return sequence;
}
