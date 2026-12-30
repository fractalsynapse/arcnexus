const retiredGuidancePatterns = [
  /\brequest-(?:research|supplier|archive)\b/i,
  /\breviewer\/assessment\b|\binspect reviewer assessment\b/i,
  /\bselected operations\b/i,
  /\bmapped (?:operations?|inbox|edits?|transform|inquiry|capabilit(?:y|ies)|local MCP)\b/i,
  /\boperation (?:selection|parameters?|binding|categor(?:y|ies)|spec(?:ification)?|catalog|handler|authority|scope)\b/i,
  /\boperation-authority\b|\btyped operation\b|\boperation's selected\b/i,
  /\bgrants operations\b|\bnot a shell language\b|\barbitrary shell\b|\braw shell command\b/i,
  /\.arc\/architecture\/operations\b|\barcnexus_operations\b/i,
  /\bunmapped (?:capability|check|edits?|operation)\b/i,
] as const;

/** Keep the guard on current guides and references, not preserved historical evidence. */
function currentGuidancePath(path: string) {
  if (
    path === '.arc/architecture/project.yaml' ||
    path === '.arc/architecture/plan-template.md' ||
    path.startsWith('.arc/architecture/roles/') ||
    path.startsWith('.arc/architecture/components/') ||
    path.startsWith('.arc/architecture/standards/')
  )
    return true;
  if (
    path === 'docs/dev.md' ||
    path === 'docs/charter.md' ||
    path === 'docs/interface/README.md' ||
    path === 'docs/interface/arcnexus-project.md' ||
    path === 'packages/foundation/docs/owner-quality.md' ||
    path.startsWith('docs/foundation/') ||
    path.startsWith('docs/release/')
  )
    return true;
  return /^(?:packages|apps)\/[^/]+\/(?:README|contract)\.md$/.test(path);
}

/** Find retired operation vocabulary in current guidance while allowing preserved history. */
export function retiredGuidanceFindings(
  paths: readonly string[],
  read: (path: string) => string,
): string[] {
  const findings: string[] = [];
  for (const path of [...paths].filter(currentGuidancePath).sort()) {
    const lines = read(path).split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
      for (const pattern of retiredGuidancePatterns) {
        const match = pattern.exec(line);
        if (match) findings.push(`Retired guidance wording at ${path}:${index + 1}: ${match[0]}`);
      }
    }
  }
  return findings;
}
