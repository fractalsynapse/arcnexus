import type { Capture } from './catalog.js';

type Location = { component: string; activity?: string } | { role: string; instruction?: number };

function paragraphIndex() {
  const passages = new Map<string, (Location & { line: number })[]>();
  function measure(text: string, location: Location) {
    let line = 1;
    for (const part of text.split(/(\r?\n(?:[ \t]*\r?\n)+)/)) {
      const key = part.trim().replace(/\s+/g, ' ');
      if (key) {
        const entries = passages.get(key) ?? [];
        entries.push({
          ...location,
          line: line + part.slice(0, part.search(/\S/)).split('\n').length - 1,
        });
        passages.set(key, entries);
      }
      line += part.split('\n').length - 1;
    }
    return Buffer.byteLength(text);
  }
  return { measure, passages };
}

/** Index whole paragraphs by content without echoing the guide into the prompt. */
export function structure({ components, roles }: Capture) {
  const { measure, passages } = paragraphIndex();
  const inventory = Object.values(components).map(({ id: component, purpose, activities }) => ({
    component,
    purposeBytes: measure(purpose, { component }),
    instructions: Object.fromEntries(
      Object.entries(activities).map(([activity, v]) => [
        activity,
        measure(v.instructions, { component, activity }),
      ]),
    ),
  }));
  const shared = Object.values(roles).map(({ id: role, purpose, instructions }) => ({
    role,
    purposeBytes: measure(purpose ?? '', { role }),
    instructions: (instructions ?? []).map((text, instruction) =>
      measure(text, { role, instruction }),
    ),
  }));
  const repetitions = Array.from(passages.values())
    .filter((group) => group.length > 1)
    .map((locations) => ({ locations }));
  return { components: inventory, roles: shared, repetitions };
}

/** Summarize shared bindings once. An inventory is not a claim of assessment. */
export function assessmentSurvey(capture: Capture) {
  const entries = Object.entries(capture.components).flatMap(([component, member]) =>
    Object.entries(member.activities).map(([activity, { role, standards, executor }]) => ({
      component,
      value: { activity, role, standards, executor },
    })),
  );
  const { repetitions } = structure(capture);
  return {
    bindings: groupBindings(entries),
    repetitions: repetitions.map(({ locations }) =>
      locations.map((item) =>
        'component' in item
          ? [item.component, item.activity, item.line]
          : [item.role, item.instruction, item.line],
      ),
    ),
  };
}

export function groupBindings<T extends object>(entries: { component: string; value: T }[]) {
  const groups = new Map<string, T & { components: string[] }>();
  for (const { component, value } of entries) {
    const key = JSON.stringify(value);
    const group = groups.get(key);
    if (group) group.components.push(component);
    else groups.set(key, { ...value, components: [component] });
  }
  return [...groups.values()];
}
