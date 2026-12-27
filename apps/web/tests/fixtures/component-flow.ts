export const component = { id: 'service', path: '.arc/architecture/components/service.yaml' };
export function flowFixture() {
  const activity = (fields?: { instructions?: string; purpose?: string }) => ({
    role: 'engineer',
    profile: 'gpt-sol',
    instructions: 'Read the service.',
    environment: 'host',
    shell: {},
    data: { resources: [] },
    verification: [],
    standards: [],
    ...fields,
  });
  return {
    id: component.id,
    kind: 'plugin',
    purpose: 'Describes one service.',
    owns: ['packages/service'],
    activityFlow: { sequence: ['review', 'index-audit'], requested: ['research'] },
    activities: {
      review: activity(),
      'index-audit': activity({ instructions: '## Audit\n\nKeep the exact IDs.' }),
      research: activity({ purpose: 'Gather evidence for implementation.' }),
      'dependency-survey': activity(),
      'project-planning': activity(),
    },
  };
}

export function dependencyDraft() {
  const draft = flowFixture();
  const sequences = {
    narrow: { purpose: 'Inspect the public surface.', sequence: ['project-planning', 'review'] },
  };
  const requires = [{ capability: 'ledger', when: ['narrow'] }];
  Object.assign(draft.activityFlow, { sequences, include: ['correction'] });
  Object.assign(draft, { dependencies: { requires, validation: ['invoices'] } });
  Object.assign(draft.activities.review, { service: { observe: ['database'] } });
  return { draft, requires };
}
