import type { IconName } from '../controls/icon.js';

/** Use the same activity glyph on its rollup control and response launchers. */
export function responseActivityIcon(activity?: string): IconName {
  switch (activity) {
    case 'updating':
      return 'compass';
    case 'planning':
      return 'route';
    case 'testing':
      return 'flask';
    case 'implementation':
      return 'code';
    case 'review':
      return 'checklist';
    case 'assessment':
    case 'security':
    case 'performance':
    case 'code-quality':
    case 'test-coverage':
    case 'extensibility':
      return 'review';
    case 'research':
      return 'info';
    default:
      return 'file';
  }
}
