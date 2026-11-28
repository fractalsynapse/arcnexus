export const catalogRoot = '.arc/architecture';
export const projectCatalogPath = `${catalogRoot}/project.yaml`;

/** Locate a definition by its catalog family and declared identity. */
export function definitionPath(family: string, id: string) {
  return `${catalogRoot}/${family}/${id}.yaml`;
}
