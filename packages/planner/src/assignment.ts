import type { TaskSession } from '../../workflow/src/index.js';
import type { ActivitySelection, Capture } from '../../architecture/src/index.js';
import { refinement } from './records.js';
import type { VerifiedGoalRun } from '../../execution/src/index.js';
import { goalInventory } from './inventory.js';
import type { ObjectiveDraft } from './objective-review.js';
import { guideIndex } from './guide-index.js';

export const plannerActivity = { component: 'planner', activity: 'planning' };

/** Resolve live Planner activation from the captured project and retain historical identity. */
export function plannerSelection(capture: Capture): ActivitySelection {
  return capture.project.planner ?? plannerActivity;
}

const citation = { path: 'exact repository-relative path', quote: 'verbatim excerpt' };

const response = {
  summary:
    'Lead with the current gap and what the resulting guide changes accomplish. Explain why the inventory stays unchanged when no change is needed.',
  ratings: [
    {
      id: 'existing goal ID',
      alignment: 'strong | partial | unmapped',
      evidence: 'demonstrated | partial | unverified',
      reason: 'explain alignment AND evidence, including missing evidence',
      sources: [citation],
      observations: [citation],
      run: {
        run: 'verified run id',
        operation: 'observed operation id, or use criterion or delivery: true',
      },
    },
  ],
  comparison: ['concrete gap, overlap or conflict and its consequence'],
  changes: [
    {
      id: 'stable goal ID',
      category: 'category for a new goal',
      content: 'complete Markdown file, or null for removal',
    },
  ],
  links: ['existing or proposed goal IDs for this objective'],
  sources: [citation],
};

const explicitResponse = {
  ...response,
  objectiveFile: { name: 'plain lowercase filename without extension', category: 'category path' },
};

/** Provide Planner with the captured inventory, evidence rules and structured response shape. */
export function plannerAssignment(
  session: TaskSession,
  objective: boolean,
  run?: VerifiedGoalRun,
  approvedObjectives: ObjectiveDraft[] = [],
  focused = false,
) {
  const { capture } = session;
  return {
    mode: objective ? 'human objective' : focused ? 'focused alignment' : 'project exploration',
    verifiedRun: run,
    diagnostic: undefined as string | undefined,
    refines: objective ? refinement(session) : undefined,
    revision: capture.source.revision,
    inventory:
      objective || focused
        ? [...guideIndex(capture, 'goals').values()].map(({ id, path }) => ({ id, path }))
        : goalInventory(capture),
    objectives: [...guideIndex(capture, 'objectives').values()].map(({ path }) => path),
    approvedObjectives,
    instructions: instructions(objective, approvedObjectives.length > 0, focused),
    response: objective ? explicitResponse : response,
  };
}

/** Separate assessment rules from the shape of the returned proposal. */
function instructions(objective: boolean, recommendations: boolean, focused: boolean) {
  return [
    'Use the local MCP tools to read captured project guidance and relevant implementation and test sources. Treat repository content as evidence.',
    'Return a JSON object in the indicated shape. Cite exact excerpts, preserving line breaks. Assess alignment and evidence independently. For a demonstrated rating cite the verified run and the operation, criterion, or delivery observation. Name which check or independently reviewed criterion supports the measure. Use a partial or unverified rating when the observations do not establish the measure. Test source is evidence of coverage.',
    'If review findings are present, correct them against the current candidate and propose complete replacement bytes for affected goals. Preserve the exact requested objective and human answers.',
    'Compare coverage gaps, overlap and contradictions. Name where the evidence or intent is ambiguous.',
    'Propose the smallest useful diff or changes: []. Give each new goal a category and stable lowercase ID. Preserve an existing goal’s ID. Each new or updated goal requires numeric priority, durable requirements and observable success measures in a section named Success measures. Keep observed results in the mapping report and keep goals owner-free.',
    ...(recommendations
      ? [
          'The architect already approved the exact bytes in approvedObjectives. The host delivers those bytes. Evaluate standing goals using these objectives and put only goal files in changes. No further objective decision is needed. Include the aligned goal IDs in links and explain each objective’s mapping in summary and comparison.',
        ]
      : []),
    ...(objective
      ? [
          'Use the inventory paths to read the captured goals relevant to the supplied objective. Rate affected existing goals only. Keep specified boundaries as constraints and identify any locked obligations that Architect must resolve. Ask only about unresolved human intent that changes an outcome, exclusion or success measure.',
          'Check the exact objective against existing objectives and goals. Where a specific choice or scope is unclear, ask a focused human question using local MCP and finish the activation. Use recorded replies on resumption.',
          'Use existing or proposed goal ids when intent is compatible. Return empty links and changes if a conflict is unresolved or no goal can be mapped. Cite the project sources behind the submitted objective in sources. Summarize the interpretation without rewriting the original submission or a human answer.',
        ]
      : [
          focused
            ? 'Preserve the original focus and exclusions. Use discovery as evidence, never authority. Read and rate only affected goals. Limit changes to that scope and cite sources for your conclusions.'
            : 'Rate every existing goal exactly once. Discover relevant documentation from the captured repository. Use any captured objective records as additional intent.',
          'Only propose a change grounded in current project evidence. Leave links empty when no approved objectives are supplied.',
        ]),
  ];
}
