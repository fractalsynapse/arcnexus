---
id: readable-handoff
---

# Preserve readable reviewer and maintainer handoffs

Make collaboration records sufficient for a reviewer or returning maintainer to understand the work and continue it without the prior agent transcript. Provide the same handoff outcome through GitHub issues and pull requests and through durable Git-only work and review records.

Preserve the original intent and observable acceptance in the issue or equivalent work record. Explain what actually changed and why through attributable progress comments and commit messages. Keep changes in direction and unresolved acceptance visible rather than silently replacing the original intent.

The pull request or equivalent review record explains the resulting behavior, identifies the candidate revision and independent review and check observations, and states remaining risks, missing evidence and unfinished work. Distinguish steward claims, local checks, independent review, hosted checks and confirmed integration; unavailable or pending observations cannot appear passed.

After interruption, the linked records identify the last confirmed checkpoint, completed and pending work, any unresolved finding or prerequisite, and the next action with its accountable role. Use retained evidence references for detail while keeping the handoff itself readable. Collaboration summaries document observed state and confer no approval or publication authority.

## Observable success

- In both GitHub and Git-only configurations, a reviewer can follow the work record, progress history, commits and review record to recover original intent, acceptance, actual changes and their rationale without reading the prior agent transcript.
- The review record identifies the assessed revision, applicable independent review and check results, and remaining work. Failed, skipped, pending and unavailable evidence remain distinguishable from passing observations.
- Following an interruption during engineering or delivery, a returning steward can identify the last confirmed checkpoint and next accountable action from the linked collaboration records. An uncertain effect remains explicitly unresolved until confirmed.
- A later correction preserves the original intent, acceptance and historical findings while making the current checkpoint and remaining obligations clear.
