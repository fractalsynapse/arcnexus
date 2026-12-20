/** Shared transport vocabulary for the scoped browser feed. */
export const projectFeedHeader = 'x-arcnexus-project-feed';
export const projectFeedPath = '/live';
export const projectFeedEvents = ['command', 'journal'] as const;
export type ProjectFeedEvent = (typeof projectFeedEvents)[number];
