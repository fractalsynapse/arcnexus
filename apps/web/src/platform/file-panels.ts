import type { ReactNode } from 'react';
import type { DisplayRegistration } from '../../../../packages/ui/src/index.js';

/** Use the same layout and display settings for authored and captured files. */
export function filePanels(
  content: ReactNode,
  changes: ReactNode,
  information?: ReactNode,
): DisplayRegistration[] {
  return [
    ...(information
      ? [
          {
            id: 'information',
            label: 'File information',
            content: information,
            defaultRegion: 'top' as const,
          },
        ]
      : []),
    { id: 'content', label: 'Content', content },
    { id: 'changes', label: 'Changes', content: changes, defaultRegion: 1 },
  ];
}
