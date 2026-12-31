# Service plugin contract

Stage · **Proposed**.

Service binds a captured set of development services and exact diagnostic
commands to the current milestone's managed provider. Only the trusted
Launcher can choose a Compose project, manifest, working directory or Docker
connection. Service results are observations. They do not constitute formal
verification or permission to write source.

## Acceptance scenarios

| ID | Observable result |
| --- | --- |
| SVC-1 | The index lists only current service grants and literal diagnostics. No grant or provider leaves only index. Unknown fields, project switches and arbitrary execution fail before dispatch. |
| SVC-2 | Status, logs, health and endpoints refer only to granted services. Restart and rebuild reconcile the checked source and approved images. Diagnostic arguments are passed as a vector. |
| SVC-3 | Two independent Compose projects have distinct networks, volumes, databases and dynamically assigned loopback endpoints. Restarting or cleaning one leaves the other usable. |
| SVC-4 | A removed legacy isolation or fixture configuration is rejected with an explicit migration error; Service never selects a fallback provider or executes against an unbound project. |
