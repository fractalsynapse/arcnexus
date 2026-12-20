export const catalogRoot = '.arc/architecture';
export const projectCatalogPath = `${catalogRoot}/project.yaml`;

/** Resolve the directory of an architecture definition family. */
export function catalogDirectory(family: string) {
  return `${catalogRoot}/${family}`;
}

/** Locate a definition by its catalog family and declared identity. */
export function definitionPath(family: string, id: string) {
  return `${catalogDirectory(family)}/${id}.yaml`;
}
