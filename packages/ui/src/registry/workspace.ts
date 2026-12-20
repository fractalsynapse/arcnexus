import type { ComponentType, PropsWithChildren, ReactNode } from 'react';
import type { ColumnCount, PanelRegion } from '../layouts/panels/presets/index.js';
import type { TabSection } from '../controls/tabs.js';
import type { Operation } from '../commands/command-binding.js';

export interface DisplayRegistration {
  id: string;
  label: string;
  content: ReactNode;
  defaultRegion?: PanelRegion;
}

export interface Workspace {
  path: string;
  label: string;
  titleAction?: ReactNode;
  content?: ReactNode;
  sections?: readonly TabSection[];
  headerAction?: ReactNode;
  parent?: string;
  backTarget?(path: string): string;
  match?: (path: string) => boolean;
  alias?: (location: string) => boolean;
  title?: ComponentType;
  breadcrumbs?: ReactNode;
  context?: ReactNode;
  scope?: ComponentType<PropsWithChildren>;
  defaultOperation?: Operation;
  defaultColumns?: ColumnCount;
  displays?: readonly DisplayRegistration[];
}

export type WorkspaceFeature = Pick<
  Workspace,
  'titleAction' | 'content' | 'sections' | 'context' | 'scope'
>;
