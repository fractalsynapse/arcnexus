import { team } from '../../team/src/index.js';
import type { Capture } from './catalog.js';
import { requestedActivity } from './research.js';

export interface ActivitySelection {
  component: string;
  activity: string;
}

/** Use the first model activity in the owner's captured sequence for protected drafts. */
export function stewardSelection(owner: string, capture?: Capture): ActivitySelection {
  const component =
    capture && Object.hasOwn(capture.components, owner) ? capture.components[owner] : undefined;
  if (!component?.activityFlow) return { component: owner, activity: 'documentation' };
  const activity = component.activityFlow.sequence.find((id) => {
    const entry = component.activities[id];
    return entry?.profile && !entry.executor;
  });
  if (!activity) throw new Error(`No model activity for protected documentation owned by ${owner}`);
  return { component: owner, activity };
}

/** Resolve the special actor bindings and ordinary declared activities. */
export function resolveActivity(capture: Capture, selection: ActivitySelection) {
  const id = componentID(capture, selection);
  const component = team.list(capture.components, { component: id })[0];
  if (!component) {
    throw new Error(
      `Unknown component: ${id}; valid components: ${Object.keys(capture.components).join(', ')}`,
    );
  }
  const name = selection.activity;
  const activity =
    component.activities && Object.hasOwn(component.activities, name)
      ? component.activities[name]
      : undefined;
  if (!activity) {
    throw new Error(
      `Unknown activity: ${name}; valid activities for ${id}: ${Object.keys(component.activities ?? {}).join(', ')}`,
    );
  }
  if (
    (component.activityFlow?.requested.includes(name) ?? name === 'research') &&
    !requestedActivity(capture, id, name)
  )
    throw new Error(
      `Requested activity ${id}/${name} requires a purpose, model and mapped read-only tools`,
    );
  const actor = activityActor(capture.project, { component: id, activity: name });
  if (activity.executor === 'host')
    throw new Error(`Activity ${id}/${name} is host-only and has no Codex request`);
  return { actor, component, name, activity } as const;
}

/** Determine authority from the captured project binding and exact activity. */
export function activityActor(
  { director, council }: Pick<Capture['project'], 'director' | 'council'>,
  { component, activity }: ActivitySelection,
) {
  if (matches(director, component, activity)) return 'director';
  if (council?.some((member) => matches(member, component, activity))) return 'reviewer';
  return 'steward';
}

/** Translate reserved actor selectors while preserving direct component selection. */
export function componentID(
  capture: { project: Pick<Capture['project'], 'director' | 'council'>; components: object },
  selection: ActivitySelection,
) {
  const { director, council } = capture.project;
  const matches = council?.filter((member) => member.activity === selection.activity) ?? [];
  const external =
    selection.component === 'reviewer' && !Object.hasOwn(capture.components, 'reviewer');
  if (external && matches.length !== 1)
    throw Error('Unknown activity for reviewer: ' + selection.activity);
  const alias = selection.component === 'director' ? director : external ? matches[0] : undefined;
  if (alias && selection.activity !== alias.activity) {
    throw new Error(
      `Unknown activity for ${selection.component}; valid activity: ${alias.activity}`,
    );
  }
  return alias?.component ?? selection.component;
}

/** Identify special actors by both the captured component and activity. */
function matches(binding: ActivitySelection | undefined, component: string, activity: string) {
  return binding?.component === component && binding.activity === activity;
}
