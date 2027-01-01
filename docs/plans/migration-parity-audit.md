# Meta-harness migration parity audit

Scope: the W0–W7 migration plan and the contracts, schema fields and tests it names.
Status meanings: **covered** = implementation and a focused test exist; **partial** = implementation exists but live/independent evidence is missing or coverage is indirect; **gap** = not demonstrated or not documented. This audit does not close W6/W7 or the migration goal.

| Workstream | Capability / contract | Implementation | Test / evidence | Parity finding |
| --- | --- | --- | --- | --- |
| W0 | Approved goal, pre-approved contracts, Architect-owned verification scripts | Goal and approval flow present; verification scripts owned through captured architecture | Architecture capture / authority tests | Capability present; Experiment D live use not yet demonstrated |
| W1 | Ownership and component dependency profiles drive Director DAG | Architecture capture and Director sequence selection | `parallel-milestones`, architecture capture tests | Covered for the modelled paths; no orphan profile fallback found |
| W1 | Director selects each milestone activity sequence | Sequence selection in workflow planning | `parallel-milestones` and workflow units | Covered |
| W1 | Director revises strategy only after failed premise; preserves completed work | Candidate repair/replay and retained receipts | `parallel-milestones`, `reviewed-hold` | Covered in unit/integration suites; live paired trial passed focused ordering |
| W1 | Delegation proposals filed to Architecture | Delegation/escalation guidance and proposal path | Instruction/proposal tests; docs/interface delegation contract | Partial: no dedicated end-to-end delegation-filing live check in this trial |
| W2 | One same-session thread from planning through activities, self-review, verification, reflection | Workflow sequence/session path | Workflow integration tests; focused Run 379a3cb0 | Covered by unit/integration and live focused Run |
| W2 | Sequence verification and reflection routing | Sequence-level verification hooks and reflection outcome | `parallel-milestones`; verification suites | Covered |
| W2 | Verification scripts Architecture-owned per sequence | Architecture verification plans / scripts | Architecture and execution verification tests | Partial: live Experiment D script ownership not yet re-qualified |
| W3 | One development Compose specification per milestone | `developmentCompose` in captured project; Compose service lifecycle | `development-compose`, `development-confinement`, `development-stack` | Covered; live focused Run used Compose tests service |
| W3 | Bubblewrap-confined development tests service | Development Dockerfile installs bwrap; tests service carries AppArmor/seccomp policy | `development-confinement`; live bwrap checks | Covered |
| W3 | Tests service provides Git metadata and Playwright Chromium | Compose tests command initializes Git; Dockerfile installs Chromium | `development-confinement`; live Run 48/54 | Covered |
| W3 | VM/test-stack isolation removed; no legacy fallback | `rejectLegacyExecutionConfiguration` guard; no provider fallback | `legacy-removal.test.ts`; audit grep finds only guard/test references | Covered; guard is intentional compatibility refusal, not an orphaned path |
| W3 | Dynamic ports and scoped shell/data/service MCP tools | Development Compose port allocation and service broker | `development-compose`, `development-stack`, service broker tests | Covered in focused tests |
| W4 | Milestone integration into central task branch while reflection runs | `finishContribution` joins integration and reflection with `Promise.allSettled` | `parallel-milestones` (10 pass) | Covered by unit/integration; live reflection overlap not separately instrumented |
| W4 | Real-time project milestone concurrency | Catalog `agentConcurrency`; platform assignment notices carry it; launcher `ReceiptHosts` uses live capacity | `receipt-hosts` (4 pass, includes 1→4 without restart); catalog tests | **Partial**: deterministic scheduling coverage exists; no end-to-end live launcher 1↔4 qualification with platform setting changes |
| W4 | `agentConcurrency` schema field/API used and documented | Used by catalog, platform project-settings and launcher assignment notice; contract documented in `docs/interface/agent-concurrency.md` | Catalog tests, project-settings operations, launcher scheduler test (4 pass) | Covered for code/tests/docs; live launcher 1↔4 qualification still partial |
| W5 | Final verification and independent reviewer council in parallel | `verify()` runs checks and `conveneCouncil`; task branches gate publication | `quality-scope` (6), `failed-check-rejection` (2), `recovered-acceptance` (18) | Covered in integration suites; final live council over a fresh delivery not yet run |
| W5 | Auto-merge through collaboration boundary | Staging publisher / guarded staging path; delivery integration | Delivery/retained-publication tests; focused Run merges in trial | Partial: live automatic staging integration at new baseline not re-run after background renewal |
| W5 | Close task with final checkpoint and metrics | Final node retained until council/verification/publication; measurements | `milestone-timing`, measurement tests | Partial: no complete W5 final-live checkpoint/metrics receipt in this session |
| W6 | Experiment D uses architect-pre-approved contracts and Architect-authored verification scripts | Planned/partly represented in architecture-owned verification; trial harness still uses ad-hoc scripts | No complete Experiment D live receipt | **Gap**: harness/qualification still to align with pre-approved contracts and Architect-authored scripts |
| W7 | Legacy deletion, migration parity, maintenance | VM/test-stack fallback removed; guard test covers absence | `legacy-removal.test.ts`; audit grep | Partial: legacy guard verified; full W7 parity sweep and deletion audit not complete |
| W7 | Final verification, reviewer council, auto-merge, checkpoint/metrics closure | Council/verification/auto-merge components exist | Integration suites above | **Gap**: end-to-end final closure evidence missing |

## Concrete remaining W6/W7 work items

1. ~~Document the `agentConcurrency` platform/launcher contract and its 1↔4 live scheduling semantics in `docs/interface`~~ — added as `docs/interface/agent-concurrency.md`; live qualification remains.
2. Run an end-to-end live launcher qualification that changes project `agentConcurrency` from 1 to 4 (and back) and observes scheduling without restart, using the real platform assignment stream.
3. Re-run the fresh paired background/focused trial after the W4/W5 changes and record the final focused-merged-ahead-of-background timing plus the renewed background result. The current paired evidence is `attempts/attempt63/`/`attempts/attempt64/`; the original background `49e73283` failed on baseline change and the renewed background `27b0124f` completed at `8ef313d73e`.
4. Align Experiment D so contracts are architect-pre-approved and verification scripts are Architect-authored, with a live receipt for that ownership path.
5. Exercise the final W5 flow end to end: candidate verification, independent reviewer council in parallel, auto-merge through the collaboration boundary, task checkpoint, and final metrics.
6. Complete the W7 maintenance/parity sweep over all remaining legacy documentation and code references; the only current `testStack` references found were the intentional `rejectLegacyExecutionConfiguration` guard and its test.

## Audit notes

- `packages/execution/src/legacy-config.ts` intentionally rejects removed VM/test-stack fields; it is not a fallback implementation.
- The W3 Compose/Bubblewrap/Git/Chromium changes are implemented and unit-tested; the original trial was exercised against a cleaned/dedicated fixture, not production.
- The migration goal and W6/W7 remain open; this audit is a parity record, not completion evidence.
