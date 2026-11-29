import { z } from 'zod';

const fileEntry = z.strictObject({
  id: z.string(),
  priority: z.number().int().optional(),
  path: z.string(),
  category: z.string().optional(),
  name: z.string().optional(),
  description: z.string().optional(),
  document: z.string().optional(),
  editable: z.boolean().optional(),
  topics: z.array(z.string()).optional(),
  updated: z.string().optional(),
});
export const fileSummaries = z.strictObject({
  revision: z.string(),
  root: z.string().optional(),
  entries: z.array(fileEntry),
});
export const fileDocument = z.strictObject({
  revision: z.string(),
  entry: fileEntry,
  content: z.string(),
});
export const fileHistory = z.strictObject({
  revisions: z.array(z.strictObject({ revision: z.string(), updated: z.string() })),
});
export const fileDifference = z.strictObject({
  path: z.string(),
  before: z.string(),
  after: z.string(),
});

export type FileEntry = z.output<typeof fileEntry>;
export type FileCollection = z.output<typeof fileSummaries>;
export type FileDocument = z.output<typeof fileDocument>;
export type FileHistory = z.output<typeof fileHistory>;
export type FileRevision = FileHistory['revisions'][number];
export type FileDifference = z.output<typeof fileDifference>;
