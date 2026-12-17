/** Compose a Bash client for a private request stream and a separate pipeline turn signal.
 * Read stdin before acquiring the turn. Release it before writing pipeline output.
 * The Host independently validates every argument, including calls from temporary scripts.
 */
export function commandClient(name: string, wire: number) {
  return [
    '#!/usr/bin/bash --noprofile',
    'export LC_ALL=C',
    ...(name === 'arc-sql' ? ['if (( $# == 0 )); then set -- --stdin; fi'] : []),
    'if (( $# )) && [[ ${!#} == --stdin ]]; then',
    "  if IFS= read -r -d '' input; then printf 'Unexpected NUL in stdin\\n' >&2; exit 1; fi",
    '  set -- "${@:1:$#-1}" "$input"',
    'fi',
    `IFS= read -r -N 1 -u ${wire + 1} turn || exit 1`,
    `printf '+%s\\0' '${name}' "$@" >&${wire} || exit 1`,
    `printf '\\0' >&${wire} || exit 1`,
    'for field in status output diagnostic; do',
    `  IFS= read -r -d '' -u ${wire} "$field" || exit 1`,
    'done',
    `printf '\\0\\0' >&${wire} || exit 1`,
    'printf \'%b\' "$diagnostic" >&2',
    'printf \'%b\' "$output"',
    'exit "$status"',
  ].join('\n');
}
