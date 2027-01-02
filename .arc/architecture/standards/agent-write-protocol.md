# Agent write protocol

For authorized writes read the complete current file and exact digest. Never
reconstruct from previews or paging. Use `arc-edit --help` and `arc-edit --stdin`
with one JSON document per file, expected hash or null for creation, literal
content or a nonempty unique transform anchor. Put formatting inside transform.
Read the acknowledgment. Each receipt secures its own checkpoint. On stale input
reassess the changed source. Reuse prior receipts after any refusal or restart.
Deliberate replay of the same request must yield the same receipt.

A successful receipt remains retained if another request fails. Correct only the
refused request; do not repeat earlier acknowledged files after a question or
research continuation.
