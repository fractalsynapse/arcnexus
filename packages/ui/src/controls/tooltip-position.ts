const gap = 6;

/** Keep a visible tooltip adjacent to its control while the viewport moves. */
export function trackTooltipPosition(anchor: HTMLElement, tooltip: HTMLElement) {
  const position = () => {
    const rect = anchor.getBoundingClientRect();
    const view = document.documentElement;
    const scrollable = tooltip.hasAttribute('data-scrollable');
    const bounds = tooltipBounds(rect, view.clientHeight, scrollable);
    if (scrollable) fitContent(tooltip, rect.width, bounds);
    const { width, height } = tooltip.getBoundingClientRect();
    const left = scrollable ? rect.left : rect.right - width;
    tooltip.style.left = Math.max(gap, Math.min(left, view.clientWidth - width - gap)) + 'px';
    const top = height <= bounds.availableBelow ? bounds.below : rect.top - height - bounds.gap;
    tooltip.style.top = Math.max(gap, top) + 'px';
    tooltip.style.visibility = rect.bottom < 0 || rect.top >= view.clientHeight ? 'hidden' : '';
  };
  position();
  window.addEventListener('resize', position);
  window.addEventListener('scroll', position, true);
  return () => {
    window.removeEventListener('resize', position);
    window.removeEventListener('scroll', position, true);
  };
}

function tooltipBounds(rect: DOMRect, viewportHeight: number, scrollable: boolean) {
  // Joining the preview and its trigger lets the pointer enter the scrollable text.
  const space = scrollable ? 0 : gap;
  const below = rect.bottom + space;
  return {
    below,
    availableBelow: viewportHeight - below - gap,
    availableAbove: rect.top - space - gap,
    gap: space,
  };
}

function fitContent(tooltip: HTMLElement, width: number, bounds: ReturnType<typeof tooltipBounds>) {
  tooltip.style.setProperty('--arc-tooltip-anchor-width', width + 'px');
  tooltip.style.maxBlockSize = Math.max(0, bounds.availableAbove, bounds.availableBelow) + 'px';
}
