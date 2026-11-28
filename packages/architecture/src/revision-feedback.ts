import { z } from 'zod';

const replacementDrafts = z.array(z.strictObject({ path: z.string(), content: z.string() }));
const instruction = 'Use these exact replacement file drafts in the next proposal (JSON): ';

/** Carry the edited bytes through the existing exact proposal revision request. */
export function architectureRevisionFeedback(feedback: string, files: ReadonlyMap<string, string>) {
  if (!files.size) return feedback;
  const replacements = Array.from(files, ([path, content]) => ({ path, content }));
  return [feedback.trim(), instruction + JSON.stringify(replacements)].filter(Boolean).join('\n\n');
}

/** Keep retained decisions readable while their original reply retains every draft byte. */
export function summarizeRevisionFeedback(feedback: string) {
  return feedback.split('\n').map(summarizeLine).join('\n');
}

function summarizeLine(line: string) {
  if (!line.startsWith(instruction)) return line;
  try {
    const files = replacementDrafts.parse(JSON.parse(line.slice(instruction.length)));
    return 'Edited files: ' + files.map(({ path }) => path).join(', ');
  } catch {
    return line;
  }
}
