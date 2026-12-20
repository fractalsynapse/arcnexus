import { createElement as h } from 'react';

const glyphs = {
  settings:
    'M10 2h4l.6 3 2 .9L19.3 4.4l2 3.5-2.2 2v4.2l2.2 2-2 3.5-2.7-1.5-2 .9-.6 3h-4l-.6-3-2-.9-2.7 1.5-2-3.5 2.2-2V9.9l-2.2-2 2-3.5 2.7 1.5 2-.9zM12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6',
  palette:
    'M12 3a9 9 0 1 0 0 18h1a1.8 1.8 0 0 0 1.3-3c-.9-1-.3-2.5 1.1-2.5H17a4 4 0 0 0 4-4C21 6.8 17 3 12 3ZM7 11h1m3-4h1m3 2h1',
  metrics: 'M5 19v-5m7 5V5m7 14v-9',
  send: 'M7 4l13 8-13 8z',
  stop: 'M6 6h12v12H6z',
  down: 'm5 9 7 7 7-7',
  back: 'M20 12H4m7-7-7 7 7 7',
  up: 'm5 15 7-7 7 7',
  close: 'm6 6 12 12M18 6 6 18',
  check: 'm5 12 4 4L19 6',
  circle: 'M12 5a7 7 0 1 0 0 14 7 7 0 1 0 0-14z',
  issue: 'M12 7v5m0 4h.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  pull: 'M8 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm0 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm8 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM8 7v10m8 0V9a4 4 0 0 0-4-4m2-2-2 2 2 2',
  add: 'M12 5v14M5 12h14',
  refine: 'M20 10a8 8 0 1 0-2 8M20 5v5h-5',
  computer: 'M4 4h16v12H4zM12 16v4m-4 0h8',
  folder: 'M3 7V5h6l2 3h10v11H3z',
  file: 'M6 3h8l4 4v14H6zm8 0v5h4M9 13h6m-6 4h6',
  compass: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm4 5-2.5 5.5L8 16l2.5-5.5z',
  flask: 'M9 3h6m-5 0v6l-5 8a2.5 2.5 0 0 0 2 4h10a2.5 2.5 0 0 0 2-4l-5-8V3m-7 12h10',
  code: 'm8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18',
  checklist: 'M9 5H6v16h12V5h-3m-6 1V3h6v3zm0 8 2 2 4-4',
  host: 'M4 4h16v6H4zm0 10h16v6H4zM7 7h.01M7 17h.01',
  steward: 'M7 7h10v10H7zm3 3h4v4h-4zM10 3v4m4-4v4m-4 10v4m4-4v4M3 10h4m-4 4h4m10-4h4m-4 4h4',
  route: 'M5 3v7h14v4m-4-3 4 4 4-4M5 10v11m-3-3 3 3 3-3',
  review: 'm12 3 7 3v5c0 4-3 7-7 10-4-3-7-6-7-10V6zm-3 8 2 2 4-4',
  person: 'M4 20v-2a4 4 0 0 1 4-4h4m1-6a4 4 0 1 0-8 0 4 4 0 0 0 8 0m1 9 3 3 4-5',
  download: 'M12 3v12m-4-4 4 4 4-4M4 17v4h16v-4',
  info: 'M12 11v6m0-10h.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  expand: 'M15 3h6v6M21 3l-7 7M9 21H3v-6m0 6 7-7',
  restore: 'M21 3l-7 7m0-6v6h6M3 21l7-7m0 6v-6H4',
};

export type IconName = keyof typeof glyphs;

/** Render a consistently sized icon inside its labeled control. */
export function Icon({ name }: { name: IconName }) {
  return h(
    'svg',
    {
      viewBox: '0 0 24 24',
      width: 18,
      height: 18,
      'aria-hidden': true,
      fill: name === 'send' || name === 'stop' ? 'currentColor' : 'none',
      stroke: 'currentColor',
      strokeWidth: 1.8,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
    },
    h('path', { d: glyphs[name] }),
  );
}
