# Shell plugin contract

Stage · **Proposed**.

Shell is a public Cordis service. Use the agent protocol and authenticated
scope defined by [Execution](../execution/contract.md). Index the available
parsers, commands, project scripts, environment and required checks. Use
ordinary command help for details. Bind discovery and execution to the same
captured grants.

The Bash adapter validates composition with a Bash-aware parser and runs the
authorized command in the approved native Bash through Execution. Preserve
quoting, pipelines, conditionals, sequences, redirections, variables,
substitutions, loops and temporary programs within that boundary. Reject
unsupported or ambiguous authorization before execution. Provision ordinary
executables through the environment and catalog without per-command handlers.
Trusted commands delegate durable changes to the existing owning services.

## Acceptance scenarios

| ID | Observable result |
| --- | --- |
| SH-1 | An approved executable becomes discoverable and usable without a product change. A missing executable or wrong Bash version prevents activation. |
| SH-2 | A composed workload including substitutions and a temporary script matches native Bash output and exit behavior. Indirect access cannot exceed the same process, executable, filesystem, service and network grants on a real worker. |
| SH-3 | Temporary output cannot alter maintained source or publish a command. An authorized checked command returns its durable receipt. A proposed script cannot participate in its own approval and becomes available only after approved adoption. |
