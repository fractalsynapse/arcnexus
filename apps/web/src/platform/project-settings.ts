import {
  concurrencySettings,
  concurrencyPath,
} from '../../../../packages/catalog/src/concurrency.js';
import { createElement as h, Fragment, useState, type ChangeEvent, type SubmitEvent } from 'react';
import {
  documentationSettings,
  type DocumentationSettings,
} from '../../../../packages/architecture/src/documentation-settings.js';
import { Button, DialogButton, useCommandAction } from '../../../../packages/ui/src/index.js';
import { useBrowserPlatform } from './browser-platform.js';
import { projectName, type Project } from './session.js';
import { useResource } from './resource.js';

export function ProjectSettingsButton({ project }: { project: Project }) {
  const name = projectName(project);
  return h(DialogButton, {
    icon: 'settings',
    title: 'Project settings for ' + name,
    children: h(ProjectSettings, { path: '/projects/' + encodeURIComponent(project.id) }),
  });
}

function ProjectSettings({ path }: { path: string }) {
  const resource = useResource<DocumentationSettings>(path + '/settings');
  if (resource.error) return h('p', { role: 'alert' }, 'Unable to load settings for this project.');
  if (!resource.value) return h('p', { role: 'status' }, 'Loading project settings…');
  return h(
    Fragment,
    null,
    h(Concurrency, { path: path + concurrencyPath }),
    h(DocumentationForm, { path, initial: resource.value, key: resource.value.revision }),
  );
}

function Concurrency({ path }: { path: string }) {
  const resource = useResource<{ agentConcurrency: number }>(path);
  if (resource.error) return h('p', { role: 'alert' }, 'Unable to load agent concurrency.');
  if (!resource.value) return h('p', { role: 'status' }, 'Loading agent concurrency…');
  return h(ConcurrencyForm, { path, initial: resource.value.agentConcurrency, key: path });
}

function ConcurrencyForm({ path, initial }: { path: string; initial: number }) {
  const { text, setText, pending, error, onSubmit, disabled, confirmed } = useConcurrency(
    path,
    initial,
  );
  return h(
    'form',
    { className: 'arc-platform-stack', onSubmit },
    h(
      'label',
      null,
      'Concurrent agents',
      h('input', {
        type: 'number',
        min: 1,
        step: 1,
        value: text,
        disabled: pending,
        onChange: (event: ChangeEvent<HTMLInputElement>) => setText(event.currentTarget.value),
      }),
    ),
    h('small', null, 'Lowering the limit lets active turns finish before new ones start.'),
    error && h('p', { role: 'alert' }, error),
    h(Button, { type: 'submit', disabled }, 'Apply concurrency'),
    confirmed && h('p', { role: 'status' }, 'Concurrency updated.'),
  );
}

function DocumentationForm({ path, initial }: { path: string; initial: DocumentationSettings }) {
  const state = useDocumentationForm(path, initial);
  return h(
    'form',
    { className: 'arc-platform-stack', onSubmit: state.onSubmit },
    h(
      'label',
      null,
      'Documentation directories',
      h('textarea', {
        value: state.text,
        disabled: state.pending,
        onChange: (event: ChangeEvent<HTMLTextAreaElement>) =>
          state.setText(event.currentTarget.value),
      }),
    ),
    h(
      'small',
      null,
      'Enter one repository-relative folder per line. Leave blank to search the whole repository.',
    ),
    state.error && h('p', { role: 'alert' }, state.error),
    h(Button, { type: 'submit', disabled: state.disabled }, 'Save'),
    state.saved && h('p', { role: 'status' }, 'Documentation directories saved.'),
  );
}

function useDocumentationForm(path: string, initial: DocumentationSettings) {
  const [text, setText] = useState(initial.directories.join('\n'));
  const [saved, setSaved] = useState(initial);
  const { pending, error, submit } = useSetting(
    path + '/settings',
    documentationSettings,
    setSaved,
    'Could not save documentation directories.',
  );
  const directories = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const result = documentationSettings.safeParse({ revision: saved.revision, directories });
  const unchanged = JSON.stringify(saved.directories) === JSON.stringify(directories);
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    if (result.success && !unchanged) submit(result.data);
  };
  return {
    text,
    setText,
    pending,
    saved: unchanged && saved !== initial,
    onSubmit,
    error: error || (!result.success && result.error.issues[0]?.message),
    disabled: pending || unchanged || !result.success,
  };
}

function useSetting<T>(
  path: string,
  schema: { parse(value: unknown): T },
  complete: (value: T) => void,
  message: string,
) {
  const { gateway } = useBrowserPlatform();
  const { pending, error, perform } = useCommandAction();
  const submit = (value: T) => {
    void perform(async () => {
      complete(
        schema.parse(
          await gateway.read(path, {
            method: 'PATCH',
            body: JSON.stringify(value),
          }),
        ),
      );
    }, message);
  };
  return { pending, error, submit };
}

function useConcurrency(path: string, initial: number) {
  const [text, setText] = useState(String(initial));
  const [saved, setSaved] = useState<number>();
  const { pending, error, submit } = useSetting(
    path,
    concurrencySettings,
    (settings) => setSaved(settings.agentConcurrency),
    'Could not change agent concurrency.',
  );
  const next = concurrencySettings.safeParse({ agentConcurrency: Number(text) });
  const unchanged = (saved ?? initial) === Number(text);
  const disabled = !next.success || unchanged || pending;
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    if (!disabled && next.success) submit(next.data);
  };
  return {
    text,
    setText,
    pending,
    error,
    onSubmit,
    disabled,
    confirmed: saved !== undefined && unchanged,
  };
}
