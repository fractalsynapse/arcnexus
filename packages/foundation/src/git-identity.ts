import { fileURLToPath, pathToFileURL } from 'node:url';

/** Recognize a canonical local file URL without granting access or touching the filesystem. */
export function bareRepositoryPath(remote: string) {
  if (!remote.startsWith('file:///')) return undefined;
  try {
    const path = fileURLToPath(remote);
    if (pathToFileURL(path).href === remote && !path.includes('\0')) return path;
  } catch {}
  return undefined;
}
