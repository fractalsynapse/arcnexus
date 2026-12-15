export const journalSchema = {
  runs: {
    projection:
      'CAST(id AS text) AS id, goal_id, task_id, goal, CAST(active AS text) AS active, lease, CAST(parent_id AS text) AS parent_id',
    columns: 'id, goal_id, task_id, goal, active, lease, parent_id',
    incoming:
      'id bigint, goal_id text, task_id text, goal text, active integer, lease text, parent_id bigint',
  },
  rounds: {
    projection: 'CAST(id AS text) AS id, inventory, CAST(finished AS text) AS finished, namespace',
    columns: 'id, inventory, finished, namespace',
    incoming: 'id bigint, inventory text, finished integer, namespace text',
  },
  events: {
    projection: 'CAST(id AS text) AS id, CAST(run AS text) AS run, content, recorded_at',
    columns: 'id, run, content, recorded_at',
    incoming: 'id bigint, run bigint, content text, recorded_at text',
  },
} as const;

export type JournalTable = keyof typeof journalSchema;
export type JournalRow = Record<string, string | null>;

export const journalTables = Object.entries(journalSchema) as [
  JournalTable,
  (typeof journalSchema)[JournalTable],
][];
