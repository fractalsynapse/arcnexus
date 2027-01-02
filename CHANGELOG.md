# Changelog

## [Unreleased]

## [0.5.0]

- Record non-null closure report metrics (elapsed time, native elapsed time and reported tokens) at merged task completion; retire landed local task branches through the staging publisher; and materialize the issue #880 W0 architect pre-approval in the captured project (#880).

- Fix development Compose service startup so the database URL resolves inside the tests container and the non-root tests process owns its workspace during migration; verified by a live Compose preflight with healthy PostgreSQL/tests, 45 migrations, restart and scoped cleanup (#880).

- Schedule focused hosted Plan, Architect and Run receipts ahead of background work, retain exact dependency and approval waits, and let a Refine receipt yield its worker at a reconciled boundary (#809).

- Complete the W3b development Compose migration: delete the legacy test-stack/protocol, predecessor/provisioning and runner-availability paths; reject removed configuration with explicit migration errors; route service checks, consumer checkpoints and Service MCP through the development Compose project; add concurrent-isolation, migration/health, failure-cleanup, scoped-MCP and legacy-removal suites; update the execution/service contracts, READMEs and registry (#880).

- Require production plans to include production milestones, keep verification
  scripts Architecture-owned, and treat preapproved contract/guide changes as
  ordinary work (#880).

- Derive milestone dependencies from component capability profiles, allow an
  explicit named sequence per milestone, and require explicit provider choice
  when a capability has multiple candidate milestones (#880).

- Attach formal verification only to the activity sequence after self-review,
  remove per-activity verification exceptions and optional-during checks, and
  route Architecture ownership checks through the sequence gate (#880).

- Route Coordination, Platform and host-app PostgreSQL checks through the
  shared Compose `tests` service instead of the private PostgreSQL fixture;
  supervised Compose checks may bind a scoped service (#880).

- Add the project-level development Compose specification and a scoped
  per-milestone lifecycle runtime with isolated projects, dynamic loopback
  endpoints, health waits, restarts/rebuilds and cleanup on failed startup
  (#880).

- Add the scoped development service broker and milestone lifecycle wrapper,
  allowing only granted Compose inspection, diagnostics and control
  operations on the bound milestone project (#880).

- Build the development `tests` image from the milestone worktree instead of a
  bind mount and grant the Host access to the local Docker socket/CLI for the
  scoped development Compose runtime (#880).

- Route milestone service lifecycle, service MCP operations and service checks
  through the development Compose runtime when the captured project declares
  `developmentCompose`; legacy test-stack paths remain only for projects
  without the new declaration during migration (#880).

- Delete the launcher test-stack/private PostgreSQL/assembly-worker runtime,
  its test-stack images and test Compose definition; launcher assignments now
  reject `testStack`/`postgresqlImage` and the Host receives Docker access
  for the per-milestone development Compose runtime (#880).

- Remove the private PostgreSQL fixture and assembly verification path from
  the architecture schema, execution checks, Host bindings and verification
  identities; service checks now use the development Compose service path
  (legacy test-stack compatibility remains only for un-migrated fixtures)
  (#880).

- Group production behaviors that share one implementation and verification,
  and report unavailable combined provider evidence at plan time instead of
  assigning a slice that cannot meet the files/min target (#864).

- Require production milestones to name a captured failing assertion and final
  passing evidence, avoid Host-only or missing-service evidence, and include
  the complete change and tests needed to meet the files/min target (#864).

- Allow a verification check to bind both its private PostgreSQL fixture and a
  scoped Compose `tests` service, and bind Coordination's tagged PostgreSQL
  check directly to both while retaining its inherited Testing checks (#864).

- Keep production milestones small and independently acceptable, plan the
  smallest production slice with only its required contract prerequisites, and
  leave unrelated production behavior for a later revision (#864).

- Clarify Testing guidance to confirm the final captured suite and command before
  recording a prediction, avoiding obsolete predictions that cannot be withdrawn
  (#864).

- Compact the component index by defaulting contribution owners, correct the
  duplicate integrated contribution names, make local-work guidance actor-specific,
  trim shared guidance strings and consolidate Planner and Director planning guidance
  (#864).

- Scope shared agent protocol into write, verification and routing standards,
  remove duplicated role restatements, attach the TypeScript standard consistently
  and point computational investigation to the worked scripting guidance (#864).

- Present retained research reports as historical evidence when recorded under an
  earlier revision, with provenance and current-authority notes while preserving the
  original reports (#864).

- Replace retired operation-model wording in shared roles and current guidance,
  correct historical plan references, and reject retired guidance vocabulary in the
  specification check (#864).

- Give final council assessments the independent verdict response schema while
  requested assessment reports keep the research-report schema, and name current
  captured reviewer council activities in CLI, Agent and guide references (#864).

- Allow an isolated steward to demonstrate already satisfied behavior from approved
  checkpoint evidence and explicitly identified nonbehavioral documentation while preserving all sequence checks and independent review (#861).

- Resume an explicitly authorized isolated Director clarification at its confirmed activity and show the
  requesting steward the operator’s evidence without waiving checks (#861).

- Keep hosted strategy reuse within the originating operator, pause deferred
  admissions for retry, serialize verification decisions, release completed
  services, check private dependencies and merged activities, and reconcile
  earlier staging effects before requiring council approval for a new landing (#861).

- Preserve unconsumed answers during deferred admission, bind changed behavior
  to accountable writers and acceptance, share Director context across revisions,
  overlap independent engineering with checks and report elapsed time separately
  from owner effort (#861).

- Show stewards and the Director downstream acceptance and dependency paths
  before changes and when resolving supplier requests (#861).

- Show the current Testing obligation separately from failed historical replays
  to stewards, Direction and research. Resume an explicitly identified stale
  escalation on the verified checkpoint without granting verification credit (#861).

- Share one source export across admission checks. Recheck linked consumers
  against their producer, retain interrupted token usage and bind a fresh
  isolated trial to the verified expired checkpoint (#861).

- Keep optional milestone investigations separate from formal checks, including
  after worker recovery. Retain diagnostics and predictions for review while
  requiring independent baseline replay and candidate verification.

- Show service-bound inputs alongside the owner's exact checks. Resolve a
  misclassified provisioning request at the same cursor, preserve confirmed
  contribution work and charge resumed threads only for new tokens. Report
  committed lines per file and minute alongside files per minute (#861).

- Finish each protected amendment within its own milestone. Verify the exact
  approved contract and registry change after self-review, defer Reflection on
  interruptions and report net files changed per elapsed minute (#861).

- Show stewards the Host’s verified test environment for their component when
  drafting protected changes. Keep drafts read-only and require the same checks
  before acceptance (#861).

- Restrict protected drafts to document tools even when the ordinary activity
  controls services. Request delegation reviews in Reflection only when
  handoffs occurred (#861).

- Build linked owner contributions from the paused requester’s confirmed
  checkpoint. Keep the combined source private until the requester verifies
  it and integrates the result into the task branch (#861).

- Keep compiled output read-only between matching local checks. Use
  `npm run test:built -- <owner>` to run selected suites after a build.
  Enforce behavioral predictions before implementation and require a
  cited Reflection proposal for each handoff (#861).

- Create the task branch before Director strategy. Keep checked milestone
  work in separate worktrees, reconcile interrupted merges and require
  integration and Reflection before closing each milestone (#861).

- Integrate staging automatically after the exact council decision, required CI
  and provider checks. Preserve isolated environment validation and all
  main and release approvals (#861).

- Run the five independent council activities alongside candidate checks.
  Bind each verdict and Architect feedback to the evidence it saw. Wait for
  unanimous approval and a passing checklist before staging (#861).

- Let the Director select reusable contribution sequences. Carry the
  steward’s opening strategy through corrections and self-review (#861).

- Record assertion predictions before implementation. Replay the owner’s tests
  on the original checkpoint after self-review and require the corrected
  candidate to pass independently (#861).

- Run mandatory component checks after self-review and keep earlier
  development checks optional. Inspect and edit sequence verification
  separately from agent grants (#861).

- Restore the native steward thread and its current tools on a replacement
  managed worker. Keep Reflection on the engineering conversation and hold
  work when the original identity cannot be recovered (#861).

- Retain the original submission time on new workflow receipts. Track
  milestone deadlines through supplier waits, interruption and staging
  delivery and report ready time separately (#861).

- Expose scoped development service discovery, status, diagnostics, logs,
  restart and rebuild through the Service MCP tool. The Launcher retains
  the Compose manifest, Docker access and project selection (#861).

- Read or change the project agent limit in Project settings, over the API or
  with `arcnexus platform concurrency` (#861).

- Validate milestone graphs and distinguish available capabilities, delivery
  dependencies, affected consumers, services and exclusive resources (#861).

- Domain owners contribute PostgreSQL migrations through the DB app. Database
  verifies the historical series and orders new prerequisites before setup (#861).
- Preserve focused objective discovery through goal alignment and repairs while keeping full inventory checks for open exploration (#861).
- Recover supervised verification results across provider loss, preserve baseline evidence separately and support a supervised Linux Launcher connection (#861).
- Allow complementary test selections so Host workflow checks can use a supervised sandbox with private PostgreSQL while other Host suites retain Compose (#861).
- Check tool and provider availability at hosted admission. Run owner baseline suites separately during infrastructure qualification. Keep independent protected drafts and per-owner review (#861).
- Let stewards diagnose owner and consumer errors or run a single owned test suite in confinement. Keep these observations outside acceptance. Allow approved contract-only work to retain owner checks and review without ordinary edits, and show case-level verification decisions across restart (#861).
- Reconcile a mistaken Testing pass expectation only against independently confirmed failures and require a fresh exact recheck before advancing (#861).
- Stage approved supervised verification routes before dependent activities and recover linked supplier pauses at the affected check without reordering accepted work (#861).
- Report provider refusals separately, stop abandoned shell commands while draining trusted effects and support direct SQL decoding of authorized text evidence (#861).
- Scope verification to its assignment, probe hosted capabilities before work and report supplier time and interruption causes across resumes (#861).
- Plan regression coverage per criterion, identify automatic Host checks and coalesce adjacent identical passing requests within one steward reply (#861).
- Reconcile unconfirmed Testing predictions across a directly approved verification change only after the current alternate check confirms the same prediction (#861).
- Route isolated changes to verification bindings and grants through explicit architecture review while keeping automatic local approval limited to eligible drafts (#861).
- Resolve captured assignment graphs against the exact goal and source before binding steward activities (#861).
- Prepare linked supplier source inventories during producer turns, carry forward scoped checkpoint summaries and confirmed producer regressions, and overlap declared independent build and managed verification pairs (#861).
- Clarify that arc-expect executes the regression and refuse a contradictory duplicate in the same Bash call while preserving independent passing checks (#861, #809).
- Advance ready, predeclared supplier requests and reuse verified checkpoint evidence and executable probes when their inputs still match (#861, #809).
- Validate protected drafts in isolated local runs and offer personal review before remote staging integration (#861).
- Measure Host phases and PostgreSQL calls, stream incremental history, defer paused milestone Reflection and reject blocked supplier chains before work begins (#861, #809).
- Index exact Host evidence lookups to avoid reparsing the full PostgreSQL journal for each artifact (#861).
- Keep failed optional Testing attempts in history when the same prediction is confirmed through a different supervised command and both commands remain required in Implementation (#861, #809).
- Revalidate the confirmed Testing prediction when completing the same milestone after recovery (#861, #809).
- Reject contradictory Node test totals and incomplete plans when confirming a predicted failure (#861, #809).
- Preserve the order of supervisor diagnostics and test output so strict TAP verification sees the actual report (#861, #809).
- Show the supervised regression route for completed supplier requests and support verified recovery of a repeated planning hold (#861, #809).
- Keep later approved catalog bindings when an earlier contract assignment resumes after a supplier checkpoint (#861, #809).
- Preserve unchanged catalog bytes with exact replacement proposals and support approved runtime repair before a failed task retries (#861, #809).
- Let Direction request separate steward and human review of existing project and component catalog files during a task (#861, #809).
- Bind supervised verification to approved activity or project commands and isolate PostgreSQL fixtures from nested commands (#861, #809).
- Allow an operator-approved Host replacement to recover a supplier blocked before activation at its confirmed work checkpoint (#861).
- Restore the approved task contract revision after supplier edits so detached producer checks retain their original authority (#861).
- Require separate steward approval for registered contract changes in task plans and verify a paused requester’s confirmed checkpoint before linked supplier work (#861).
- Preserve partial Compose output and environment evidence for interrupted owner checks and clarify supplier planning and verification guidance (#861).

- Survey Architect bindings and scoped SQL history, separate assessment decisions from inventory and locate retained instructions per affected activity (#861).

- Give independent guide reviewers access to their active delivery evidence and support operator-approved re-review of the unchanged rejected checkpoint (#861).

- Offer echo and common text, path, condition and comparison commands to activities with basic Shell access (#861).

- Index project history for analytical joins, align Testing instructions with checked edits, and preserve approved Host authority across Architect delivery and checkpoint recovery (#861).

- Support an operator-bound offline verification guest for project checks that exercise production sandbox creation (#861).

- Provision lockfile-matched Chromium for confined browser tests and keep CLI ownership diagnostics inside the Git fixture (#861).

- Confirm predicted failures from complete managed test reports, protect production files during Testing and support approved Host recovery at a waiting task checkpoint (#861).

- Bind managed Codex threads to the Launcher’s assigned checkout while keeping Bash inside its virtual workspace (#861).

- Lead project tool replies with a verifiable activation-local reference to the exact result, including diagnostics (#861).

- Require a separate supported conclusion for each assigned research lifecycle stage before returning or archiving a report (#861).

- Distinguish the instruction revision, inspected checkout and recorded task admission, and reject duplicate acceptance claims (#861).

- Run declared PostgreSQL checks against disposable private servers, retain results on the original receipt and lend the waiting activity’s slot to queued work (#821).

- Fence required checks on the original PostgreSQL receipt and verify isolated database commands through a private socket when explicitly bound by the Host (#821, #835).

- Keep hosted Git checkpoint confirmations independent of slow history panel reads (#848).
- Report dependency setup failures before attributing a failure to an unstarted verification command (#822).
- Include protected staging and production checks in execution economics without charging them to the active steward (#809).
- Preserve the originating verification owner across foreign supplier handoffs (#809).
- Release the managed App Server account while the launcher has no assigned workers (#774).
- Preserve approved Architect checkpoints after managed transport loss while keeping operator cancellations terminal (#774).

## [0.4.0]

- Report the packaged ArcNexus version in the OpenAPI description and operator MCP handshake (#855).

### Workflow reliability

- Recover an unpublished staging-policy hold on its original receipt with an approved runtime, fresh verification and independent review (#788).

- Verify retained activity evidence at correction checkpoints and show each Host proof once in Audit (#791).

- Retire an active SQL reader on cancellation during shutdown and preserve non-UTF-8 commit bytes in verification inventories (#842).

- Present the current retained check diagnostics to authorized repair activities while preserving the original log reference (#842).

- Show applicable command hints before the assignment and reduce wrapping in agent requests (#842).

- Put the assignment before reference material and show Architect the captured component IDs for assessment and repair (#842).

- Accept literal Bash strict-mode flags under a full Bash grant and explain how to correct refused commands (#842).

- Share the report invocation across eligible targets and compact schema-bearing tasks while retaining the exact activity, grants and verification (#842).

- Clarify where research reports cite local evidence when no public URLs were consulted (#842).

- Keep reusable command and script changes in Architect’s exact proposal. Only a missing parser or analytical relation can request Director planning during an architecture update (#842).

- Group component IDs by assignment eligibility in agent requests. Show the shared source path pattern once, retain summaries and contributions, and list verification commands with the resolved grants (#842).

- Accept an Architect-owned TypeScript script together with its provisioning and grants through the same exact proposal and approval path as other architecture changes. Reject unprovisioned scripts and steward publication (#842).

- Select an Architect assessment with `arcnexus architecture update --activity optimize` or `--activity refine` and optional feedback. The Host records the selection and preserves it during correction. All agent roles now plan evidence collection and use disposable programs for repeated comparisons. Architect assessments can also run the approved `arc-compare` script (#842).

- Inspect compact analytical schemas and scoped `arc-sql --describe` output. Query outcome fields without retrieving entire events. Script examples in `arc-sql --help` demonstrate local validation (#842).

- Support inherited command groups for shell-enabled activities. Disposable Bash programs can use `arc-sql` to process scoped JSON results locally while retaining the original queries and responses. Data discovery describes analytical expressions, functions and casts. Indexed activity lookups preserve unfinished attempts (#842).

- Add the scoped Shell and Data MCP endpoint, isolated Bash runner and PostgreSQL analytical views for the operational replacement. The Host binds grants and Architect scripts to a fixed Git revision. Architecture checks scripts against the packaged TypeScript and Node declarations. The guest checks syntax before activation without executing the script. Exact local checks run the approved script even when a candidate edits its working copy. The Host revokes analytical logins when a worker loses its receipt. Concurrent SQL requests have separate transactions. An execution-scoped evidence view exposes retained text and binary artifacts without exposing sibling tasks. Backup refuses active reader leases and restore reapplies private function permissions. Verification hashes the original log bytes, records the actual guest directory and refuses managed checks when the source differs from the admitted snapshot. Scoped Git diffs compare exported tracked files with the captured revision. Director and Reviewer activities reject steward workflow commands and managed services. Checks that declare Git inventory can audit ownership without exposing the Host repository. The managed Shell and Data endpoint prepares the same model request for inspection and activation. Conversation updates reject changes of actor, component, conversation group or captured revision. Managed project turns reopen Shell and Data with the current grants, drain pending calls and reject answers from a lost claim. The Host checks the captured activity checklist against retained local evidence, runs missing checks and revalidates the claim between commands. Architect previews show which activities and stage checks would change when scripts, instructions or grants change together. Managed documentation discovery reads regular files at the captured revision without inquiry commands or SQL access. Verification exposes the latest intact failed command for correction while keeping acceptance separate. Host checkpoints resolve exact checks without granting a model session. The project catalog now uses Shell and Data for every agent activity. The Host routes repair by resolved command and retains checked edits and scoped evidence across recovery (#842).

- Give Testing stewards an authorized `arc-expect` command for a predicted regression. The Host checks the criterion, exact optional command, assertion and failing exit against the complete TAP report. A revised prediction cannot claim an observed failure on unchanged inputs. A fresh passing Shell recheck can correct an unexpected success. Required passing checks remain independent (#842).

- Show the submitted command and recorded inputs in SQL verification history while preserving original records from earlier runs (#842).

- Name the parser actions in project tool descriptions. On refusal, show only the actions available to the current activity. Data discovery lists supported SQL functions and excluded clauses (#842).

- Preview guide changes across their consumers, compare measured contribution paths and trace adopted decisions through later outcomes (#842).

- Simplify steward guidance, expose repeated instructions and measure execution repairs, tool refusals and independent acceptance. Estimate delivery cost from complete usage and approved profile pricing when supplied. Offer integrated work with separate review for settled Coordination and Database changes (#842).

- Batch independent repository searches and expand concise Architect fixes into exact edits and evidence before review (#842).

- Compare matching lines or complete paragraphs across captured files in one repository query, with exact starting lines and ownership (#842).

- Let Architect compare activity bindings and search for several terms together, then bind checked edits to the captured Git revision (#842).

- Focus terminal Reflection on the contributing steward’s decisions and expose its measured work, refused calls and repeated reads (#842).

- Link rejected attempts and retries in Reflection, and compare alternative activity sequences against retained delivery evidence (#842).

- Compare tracked paths since a prior execution, reuse verified PostgreSQL setup and scope migration contributions and independent checks to the work required (#842).

- Centralize all 26 PostgreSQL migrations under Database ownership and preserve their exact ledger identities. Separate unguided Architect optimization from feedback-driven revisions and strengthen evidence-based Reflection (#842).

- Expose the verified predecessor setup and original ledger on a caller-owned disposable PostgreSQL connection (#842).

- Allow declared independent Compose checks to overlap confined checks and opt in to unchanged same-owner build evidence across activities (#842).

- Support named complete contribution sequences with captured activity and assignment validation (#842).

- Expose observed execution timing, supplier waits, check repetition and operator stop rationale through project history (#842).

- Keep the selected Architect activity through revisions and approvals, and distinguish feedback assessments in execution history (#842).

- Distinguish the verified landing from its parent in Reflection inputs and records (#842).

- Return unknown supplier IDs to the caller with the planned links before scheduling another contribution for the same owner (#842).

- Show the original and revised Director plans in project history searches for supplier handoffs (#842).

- Include current supplier milestone and criterion IDs in steward assignments so existing work can be linked directly (#842).

- Close managed tool connections after each response so a shared conversation can change activities without writing to a closed listener (#842).

- Separate expected negative checks from verification failures and surface the recorded reason and return activity for a steward repair in project surveys (#842).

- Preserve whitespace-only context lines in multiline evidence sent to new activity conversations (#842).

- Show Architect Reflection the approved guide diff and merged commit. Keep superseded draft edits in history without treating them as active findings (#842).

- Trace supplier activity outcomes across retries, find checks by owner and distinguish stored evidence matches by name or content (#842).

- Preserve the requesting steward’s shared conversation when Direction adds a supplier after the request (#846).

- Send changed context on shared activity turns while preserving the full request on fresh threads (#842).

- Group managed turns by activity conversation, verify model changes and expose transition usage to Architect (#842).

- Continue compatible steward activities on one managed Codex thread with current activity grants. Report first-inference and overall cache utilization separately in execution measurements, project surveys and Architect scorecards (#842).

- Reuse the managed Codex conversation for compatible same-activity response corrections and account for usage per turn (#842).

- Report Architecture Update scorecards across retries, review, verified delivery and Reflection through project history and execution metrics (#842).

- Preserve approved purpose during read-only recovery and label assessed findings separately from evidence of new discoveries (#842).

- Check guide obligations before investigating queued findings in unguided Architect assessments (#842).

- Accept Reflection citations from the current turn and recover stopped Architect receipts on an approved Host after a verified landing (#842).

- Preserve separate Architect decisions when linked findings have different delivery outcomes (#842).

- Keep earlier Architect evidence and Run strategy receipts readable without enabling obsolete command inputs for submission or retry (#842).

- Validate Markdown standards as documents when Architect revises adjacent YAML definitions (#842).

- Record the App Server model at thread creation and refuse a missing or different identity before inference (#842).

- Use captured guide checks for Plan records and exactly approved architecture updates. Mixed candidates retain full engineering checks (#842).

- Break project surveys down by activity, include Reflection corrections and surface reopened guide findings without rereading an unchanged capture (#842).

- Route exact architecture guides to independent review, reserve engineering assignments for Director, support checked guide replacements and search retained large transcripts (#842).

- Keep comparative Reflection proposals across corrections and worker loss. Architect can correct a retained report and compare earlier revisions (#842).

- Restore the self-development goal and select the admitted GPT-6.2 Sol and Astra profiles while retaining earlier model identities (#842).

- Verify approved producer checkpoints before consumer work, return retained Director answers without reopening a gate, and recover released Hosts after binding changes. Isolated Compose checks can use a verified read-only predecessor build (#809).

- Reserve task Compose networks before Host admission and retain retryable receipts for assembled test stack startup failures (#809).

- Added an opt-in native GitHub squash merge adapter for fenced staging publication. Guarded Git remains available for plain Git repositories (#809).

- Check the configured API publisher's binding and wire schemas before a hosted worker takes a receipt (#809).

- Recover unclaimed staging dispatches, preserve approved Architect delivery after a worker exits, and finish issue progress from an already verified landing. Require hosted delivery tests to exercise their PostgreSQL cases and validate Architect assignments before approval (#809).

- Run declared activity commands against a private, provider-managed Compose test stack with isolated image rebuilds, approved lockfile-based npm fetching, and service-specific restart. Use prepared candidate dependencies for checked formatting (#809).
- Check Architect runtime availability before model activation, carry historical replies by reference, and preserve exact handoff and publication recovery (#809).

### Added

- Discover and search hosted project receipts, outcomes, checks, handoffs, proposals and activity records through the API and operator MCP without mounting Host evidence files (#822).
- Retain run artifacts in the project database, let Architect discover hosted project evidence on demand, and collect evidence-linked improvement proposals through component Reflection (#822).
- Give Architect a project-wide view of unresolved findings and prior decisions. Record comparable follow-up evidence in Reflection and show assessment coverage, guide changes, and observed effects with Architect run metrics (#842).
- Require Architect's structured assessment, surface component-level activity evidence and implementation-dependent findings, and give Architect Reflection comparable prior assessments when available (#842).

- Run complete component-owned activity sequences for new assignments, show available ad hoc work in steward context, and return research reports to the requesting activity. Edit each activity instruction as one Markdown document (#793).

- Route failed checks on a confirmed staging landing back to Direction and hold other staging publications until the corrective landing is verified (#788).

- Verify maintainer-authorized production observations through a trusted release binding and retain one incident when checks fail (#788).

- Keep active tasks and goals visible in Run while filtering history, and reuse the shared agent timeline and captured file displays for each execution. Frame empty lanes, reveal complete task instructions and goal names on hover, and hide the launch button for active goals. Fold completed Run activities while keeping sections the reader opens, and distinguish a blocked run from an open question (#777).

- Show suggested answers and a write-in option for agent questions, with the decision separated from supporting context (#783).

- Connect trusted bare Git projects with ArcNexus work and review records, and route standalone publishing commands through the same hosted coordinator (#774).

- Add conditional Git staging updates, exact landing recovery after an uncertain write, and a same-transaction contributor check on bare repositories (#774).

- Configure a provider-wide rolling Host worker pool with a default of three across assigned projects (#774).

- Add a managed Codex App Server binding with one device-code sign-in and receipt-scoped worker and tool transport (#774).

- Add an opt-in staging publisher for hosted tasks, Plan, and Architect with exact candidate fencing, independent ArcNexus review, and landed-commit checks (#774).
- Let an authorized maintainer submit a contributor's exact PR head through Commands and preserve the linked issue, branch, and PR through staging delivery (#774).

- Admit independent hosted task goals in the same project with separate Host claims, execution workspaces, and receipt controls (#770).

- Share a nested Timeline, handoff Flow, JSONL Audit export, and rooted Folder tree across Plan and Architect (#770).

- Open a standard's linked Markdown in Architect File and submit exact edits through the owning steward's approval and delivery flow (#703).

- Open each file in an Architect proposal on its Diff tab with the full Content view available alongside it (#703).

- Route a missing committed Architect prerequisite back through Run's same-steward repair loop while retaining the approved scope and checkpoint (#703).

- Browse proposal YAML in the standard tree viewer and use the same short GitHub links in review prose and timeline messages (#703).

- Commit approved Architect changes before Director planning, and collect separate steward contract approvals in the same Architect timeline (#703).

- Resume a failed approved Architect delivery from its Outcome panel through the shared REST and MCP workflow operations (#703).

- Review exact Architect batches from the timeline, request revisions, and browse and edit captured architecture definitions in the shared file workspace (#703).

- Show Architect run history, metrics, captured context and the event log using the shared Plan workspace displays (#703).

- Recommend source-cited objectives from project documentation, review selected Markdown drafts, and retain discovery for read-only projects before admission (#746).

- Add a timestamped Messages view, live elapsed clocks, cumulative token reports and captured startup context to Plan (#746).

- Refresh mounted Plan panels on committed journal changes and show the retained Planner assessment in the outcome panel (#746).

- Save site schemes, page layouts and per-display color choices in PostgreSQL for the platform operator (#746).

- Offer optional full-width Top and Bottom display regions in every desktop workspace layout (#746).

- Browse historical executions from the Plan heading, with every panel scoped to the selected project and run (#746).

- Add Plan and Plan File workspaces with live metrics, grouped timeline and check evidence, captured file history, and exact goal edit approvals. Inspect retained and live tool payloads on demand (#746).

- Provision pinned Host checkouts, check gateway reachability, and support explicit provider egress and repository-scoped GitHub App publication for isolated execution (#706).

- Add the shared Data registry and isolated REST and MCP reads for captured Plan guides and execution timelines. Add resumable HTTP event streaming, verified PostgreSQL import rehearsal, operator-scoped project catalog records, and launcher enrollment and revocation (#706).

- Run Web, API, MCP, and DB setup in one local review stack. Give the gateways separate PostgreSQL roles and verify migration digests before serving requests (#706).

- Add isolated PostgreSQL cutover and writer fencing, committed timeline follow, conditional catalog updates, live launcher presence, and scoped inspection across the gateways. Use shared live and fixture views for platform management and independently loaded Plan displays (#706).

- Run isolated hosted workflows through the native Host and PostgreSQL. Add shared command receipts, pinned launcher assignments, durable approval and cancellation, and on-demand tool evidence (#706).

- Connect the browser command dock to retained hosted approvals. Add isolated launcher downloads, managed repository imports, and PostgreSQL archive and restore commands (#706).

- Let isolated gateways obtain repository-scoped read tokens from a GitHub App and provision HTTPS checkouts with the system CA bundle (#706).

### Changed

- Publish issues with the captured planning rationale, source references, decisions and next action. Group PR checks under Verification and keep progress or handoff comments short. Checkpoint and staging commit subjects identify the accountable component when the changed paths have one owner (#799).
- Keep accepted assignments, repairs, and changing verification results on the original GitHub records. Retry pending documentation after staging verification and keep private Host paths out of public records (#799).
- Let an operator approve a replacement Host image for a failed Plan before publication, then Retry the same receipt with its approved changes and evidence (#799).

- Resume eligible Plan, Architect, Run, and refinement receipts at their recorded checkpoint, including failures before the first plan. Route failed landed staging checks back to Direction. Expose Retry in the run header (#788).

- Use an exact Git staging lease and repository-scoped GitHub App Contents access for hosted publication (#774).

- Require managed Codex App Server and an exact command receipt for every hosted worker (#774).

- Register Plan, Architect, and Run launch behavior through Cordis feature contributions (#770).

- Give selected Plan and Architect runs stable links and keep file navigation and live controls scoped to the selected run. Ignore late navigation and superseded command receipts (#770).

- Share proposal dialogs, retained drafts, feedback, approval controls, and submission handling across Plan and Architect (#770).

- Configure Plan and Architect from shared agent-run and file workspaces, with reusable file viewers, reviews, and launch options (#770).

- Roll up substantive agent outcomes below Plan and Architect verification evidence. Open a readable result with recorded changes, checks, or review criteria and the original reply. Keep questions, handoffs, and retries in the timeline (#770).

- Browse typed outcome cards and open the recorded files from results or the changed-files count in the shared file tree and expandable reader (#770).

- Show recorded file comparisons inside the Outcome reader and use card layouts for response lists across Plan and Architect (#770).

- Show final model responses in a shared dialog with readable field tabs and a separate JSON viewer. Distinguish milestone groups from agent attempts (#770).

- Share a compact run metrics overview and a live outcome checklist across Plan and Architect, with recorded issue and staging PR links (#770).

- Grow command instructions up to the viewport limit and use shared expandable human questions and reviews in Timeline, Flow, and Audit (#770).

- Restore the readable full event log in Audit, show each delivery merge once, and focus Timeline on agent activities and approvals. The JSONL export retains the full journal (#770).

- Show a concise Architect outcome with proposal and delivery links, while retaining the assessment in the event log (#703).

- Keep commit identifiers in GitHub links and show relative paths in agent messages (#703).

- Share browser live updates through a project feed and replay the selected execution from its last applied cursor (#703).

- Keep idle capacity provider streams open, isolate live gateway reads from panel queries, and log how live streams end (#703).

- Automatically restore browser live updates for commands, run status and events, and keep the last loaded run visible while the gateway reconnects (#703).

- Edit proposed Architect files before requesting a revision, separate the outer review tabs, and scroll the proposal as one pane (#703).

- Read proposed files with the Architect File controls beside their diffs in Architect reviews (#703).

- Expand Architect proposal dialogs to fill the viewport and restore them without losing the selected diff or draft feedback (#703).

- Open the current project files from the latest Plan and Architect runs and preserve exact snapshots for historical runs. Refresh the registered project revision from its verified delivery branch (#703).

- Keep the Markdown editor toolbar above the sticky workspace navigation and the command console above the editor while scrolling (#703).

- Add and remove component guidance in Architect File, edit activity instructions as one Markdown document, and inspect operation and standard purposes from their bindings (#703).

- Organize Architect YAML forms into readable sections and make component guidance, activity instructions and bindings easier to edit (#703).

- Preserve the Architect proposal and approval when delivery resumes, and load verified files from the exact staging revision in managed project checkouts (#703).

- Run native planning against the captured staging tree when the Host checkout is pinned to an older revision (#703).

- Give consequences and prerequisites their own spaced panels in architecture proposal review (#703).

- Use one review action layout with approval on the right in Plan and Architect (#703).

- Show the total changed-file count in architecture proposal review (#703).

- Keep multi-file diff rows compact on desktop and speed up captured revision lookups in the file explorer (#703).

- Accept Architect review responses against the proposal's captured staging baseline when the registered project checkout differs (#703).

- Default the command console to Architect on Architect and Architect File pages (#703).

- Hide Markdown and YAML extensions in the Plan and Architect File Explorer while keeping relative folders visible (#703).

- Preserve retired Plan history through SQLite cutover, keep invalid objective edits open with validation feedback, and follow guide history across Git renames (#746).

- Open newly delivered goals from Planner outcome at the merged revision and retain links to removed goals at their captured revision (#746).

- Keep Plan objective batches evidence-driven, show the recorded actor and activity in both timelines, and label Explorer entries with their relative file paths (#746).

- Reconnect live Plan metrics after a dropped change stream and keep elapsed time scoped to the selected run (#746).

- Carry retained objective approvals straight into goal alignment with instructions scoped to standing goals (#746).

- Save Plan documentation directories directly in Project Settings and show readable labels for older objective files (#746).

- Add project documentation directory settings and use one Plan flow for objective review and goal refinement (#746).

- Show Plan processing time without approval waits. Group recommendation notices in the objective review dialog and label the draft preview in the page header (#746).

- Put objective review requests in the Plan timeline and separate draft wording from its evidence in the review dialog. Select multiple drafts beside the decision actions and confirm retained drafts in the outcome and timeline (#746).

- Keep human approval for Plan objective changes, route goal edits to independent review, and resolve categorized guide files by stable ID (#746).

- Show per-run token usage and a reported total for the active project in the Plan metrics popup (#746).

- Show compact Plan time ranges with a single date for same-day runs (#746).

- Share expansion controls and their right inset across displays and the command dock, and isolate platform state by browser composition (#746).

- Frame the Context viewer and add a subtle divider beneath its section tabs (#746).

- Add expandable YAML mappings and sequences to startup context with exact source available in a dialog (#746).

- Center shared sub-tabs and use syntax-highlighted YAML and rendered Markdown in the Plan context view (#746).

- Open the timestamped token breakdown from the Reported tokens value in Planner metrics (#746).

- Let live Plan events grow with the page, put Stop in the command composer during execution, and move reconnect into the compact round controls (#746).

- Keep the Planner outcome summary visible above report tabs and open detailed ratings and proposed documents in the shared dialog (#746).

- Follow new Plan events while the reader is at the bottom, and color operation rows by recorded status (#746).

- Restore full-width header dividers and content spacing on shared display panels (#746).

- Show numbered unified diffs with three lines of context, and give the read-only Markdown viewer the editor's frame and padding (#746).

- Increase desktop reading sizes across the browser UI and use the ArcNexus brain logo as the favicon (#746).

- Use the full Changes panel for single-file diffs and keep file tabs for release and other multi-file comparisons (#746).

- Organize the web UI into individual layout, React component, and Cordis plugin files. Separate theme preferences from color calculations (#704).

### Fixed

- Preserve pending checkpoints when hosted recovery is interrupted after confirming part of the saved work (#833).

- Keep complete hosted collaboration decisions available through scoped evidence references when activities resume (#822).

- Keep unresolved hosted activity escalations on an answerable question at the current work position (#818).

- Recognize committed source changes inside approved implementation directories when verifying Architect prerequisites (#814).

- Return failed required checks for repair before the next activity or independent review, and hold delivery when required evidence is unavailable (#780).

- Keep ordinary architecture-adoption tests inside the check sandbox and run the real namespace probe from the trusted native test environment (#784).

- Recover an active contributor PR on the same receipt when staging advances, preserving its issue and branch and refreshing independent review before publication (#774).

- Reject operation/profile category mismatches during offline specification checks and report the affected activity (#634).
- Include an originating supplier request once in steward context, preserving its evidence and the caller's later reply (#674).

- Show readable GitHub issue creation errors in historical timeline entries using the shared message renderer (#767).

- Render Plan outcomes, timeline messages, and clarifications in Markdown with short GitHub commit links (#764).

- Keep clarification questions and answers in their run timeline, render them as Markdown with wrapping, and instruct agents across projects to use Markdown for every human-facing response (#703).

- Reset Plan displays when a new run follows a completed or failed attempt, while retaining historical evidence and the context of a paused approval (#746).

- Keep live gateway streams from blocking saved Plan reports in Firefox (#746).

- Show Back on inner workspaces and keep Refine on the root workspaces (#746).

- Enlarge the Plan File Edit touch target and explain read-only historical revisions through the shared tooltip (#746).

- Let Page Settings control File Information placement and give selector options shared theme colors in Firefox and Chromium (#746).

- Keep workspace headings evenly spaced below breadcrumbs on desktop and mobile (#746).

- Keep Plan and Plan File dropdown rows consistent on narrow screens and reuse common UI controls, display logic, and theme rules (#746).

- Match the mockup's Markdown viewer and editor, use the shared heading selector for Plan File history, and describe token counts with a tooltip (#746).

- Center text and space the arrows in shared selectors, and give the Plan run selector more room beside the title (#746).

- Keep Plan File links pinned to the project and captured revision (#746).

- Use the mockup’s drag behavior in page settings, including a lifted row, visible insertion gap, and drop cancellation (#746).

- Open local review directly in a fresh browser by keeping the operator credential on the loopback Web proxy (#746).

- Restore compact Project and Connection managers and the single expand/collapse control for Plan workspace panels (#746).

- Continue observing the same GitHub pull request when an existing check suite finishes during verification (#734).

- Observe GitHub PR identity, head-pinned CI checks, and the repository's review decision through separate reads before staging publication (#731).

- Retry transient GitHub CLI HTTP responses while observing a staging pull request so an interrupted status read can recover without restarting the refinement run (#724).

- Reconcile prepared-work recovery guidance with the completed Execution, Verification and Delivery characterization, preserving the historical #701 claims. Extend publication regressions for prior-merge reuse after later staging movement, another staging advance after outdated-PR reassessment, and unavailable branch facts after successful PR lookup. Link current accountable observations and distinguish controlled check and Reviewer responses from live recovery, assembled independent acceptance, hosted gates and confirmed staging delivery ([#720](https://github.com/fractalsynapse/arcnexus/issues/720)). See the [current recovery evidence](docs/release/verification.md#current-characterization-issue-720). These contributions demonstrate no production defect requiring a behavioral correction and make no production-release claim.

- Add Workflow regression coverage for independent rejection followed by a checked-edit refusal and restart, verifying exact diagnostic and receipt handoff to Direction while preserving the issue, checkpoint, answers and original acceptance. Revalidate sequential corrections, progress detection and prerequisite gates, and correct stale recovery documentation. Controlled-provider observations with real Git/SQLite state establish deterministic coverage; live qualification, assembled independent acceptance, hosted CI and staging delivery remain separate ([#718](https://github.com/fractalsynapse/arcnexus/issues/718)).

- Retain exact requested activity-scoped MCP `tools/list` responses in activation evidence, including requested empty lists, without invoking project handlers or fabricating unrequested listings (#716).

- Reference complete refinement round reports from agent requests so subsequent rounds can start without replaying every historical evidence index (#712).

- Expose the approved Host's pinned Playwright browsers to offline repository checks through the existing read-only toolchain mount (#709).

- Clear a departed native writer during PostgreSQL cutover so hosted commands can resume the imported task and its retained evidence (#706).

- Read optional owner research history in PostgreSQL so hosted Runs can proceed from the Director's plan to steward work (#706).

- Start the Codex filesystem sandbox inside the confined Docker Host and support Codex installations with a symlinked executable (#706).

- Equip the Docker Host with Bubblewrap overlay support and require the launcher's scoped runtime policy before it can claim work (#706).

- Match the React frame to the approved layout settings and header action, and theme open selectors and tooltips across the app (#704).

- Use the default scheme from the mockup's palette popup for the background behind panels on every page (#703).

- Reveal desktop layout dividers and resize handles on hover or keyboard focus (#703).

- Use one theme color picker with dark-to-light presets and custom hex entry in the mockup's page and panel settings (#703).

- Pad the desktop's pinned workspace links evenly and round the bottom corners (#703).

- Give the header and pinned workspace links a black background and default the command panel to collapsed in the narrow layout (#703).

- Keep Plan, Architect, Run, and Release pinned while the logo and header actions scroll away (#703).

- Give the docked command panel a dark gray finish and let the round metrics row collapse it to a compact status strip (#703).

- Fill the viewport without a site frame and keep the mockup's instruction and round metrics controls at the bottom while scrolling (#703).

- Separate the file path from the revision controls with a divider that matches the breadcrumb spacing (#703).

- Align Progress, Edit, and Save with the bottom of the file revision selector (#703).

- Move file type and Git revisions into a compact dialog opened from the breadcrumb, leaving the title and path visible on file pages (#703).

- Open goal progress from each Plan goal file in a dialog with a Close button (#703).

- Describe each component tab above its list and align editable rows with their reorder and remove buttons (#703).

- Pin the fullscreen Markdown toolbar flush below the popup header while scrolling (#703).

- Group Kind, Summary, and Purpose in the component form, use expandable Markdown fields for prose, and add Objectives, Constraints, and Ownership tabs (#703).

- Grow the mockup's Purpose field with its text, simplify the operation form, and edit Network access with a checkbox (#703).

- Fit the mockup's instruction, operation selector, and Send in one row on wide layouts and give the operation selector the remaining space beside Send on narrow layouts (#703).

- Show unchanged lines as context between separate edits in the mockup's draft diffs (#703).

- Link the mockup's displayed commit refs to GitHub (#703).

- Theme the mockup's selector menus, add keyboard-selectable topic autocomplete, and simplify file information (#703).

- Start mockup page navigation at the destination heading, align wrapped page context to the left, and remove the redundant footer caption. Reuse the expandable file panels for explorers and event logs (#703).

- Use one readable tooltip style for mockup controls, file descriptions, and the Markdown editor toolbar in light and dark mode (#703).

- Match the mockup’s Raw Markdown editor to the blue palette in light and dark mode while keeping syntax highlighting readable (#703).

- Recover prepared work when staging moves while preserving the existing issue and branch, secured checked bytes and receipts, complete evidence and verbatim human answers. Retain original bases, acceptance and review observations as history; capture current staging, ownership and applicable acceptance before continuation, enforce changed ownership and retain conflicts for accountable resolution. Preserve original requirements and architectural decision gates. Require current applicable checks and fresh independent acceptance for the recovered tree, base and capture; earlier approval cannot authorize it ([#701](https://github.com/fractalsynapse/arcnexus/issues/701)).
  Observe issue-branch and PR facts before retrying uncertain or outdated publication, reconcile and reuse the same PR or confirm its prior merge without duplicate delivery, and refuse conflicting identities. Retain genuine human or external prerequisite gates with evidence. Pin delivery to the newly reviewed tree and staging parent; further staging movement requires renewed reconciliation. See the [publication recovery guide](docs/release/verification.md#publication-recovery-evidence) and its accountable component references.
  Controlled-provider regressions through production services with real Git and Coordination state cover recovered publication; they do not establish live recovery, hosted CI, configured repository review or actual staging delivery. Staging integration remains distinct from a production release.

- Recover steward holds after independent rejection through Direction’s existing correction plan, preserving the original criterion and finding, issue, branch, secured checkpoint, complete answers, exact diagnostics and retained check exits/logs or checked-edit receipts. Allow smaller sequential corrections with retained evidence and assessment against the original acceptance, without widening authority. Continue meaningful progress; stop unchanged repetition with the unresolved criterion, diagnostic, evidence and required next action. Preserve human-decision and external-prerequisite gates until satisfaction is observed, and never report held work as accepted or delivered ([#699](https://github.com/fractalsynapse/arcnexus/issues/699)).
  Controlled-provider regressions with real Git/SQLite persistence cover correction, sequential splits, restart, progress and prerequisite gates. These observations do not establish live qualification, assembled independent acceptance, hosted CI or staging delivery.

- Preserve the exact selected check operation, independent review criterion or delivery observation in goal mapping reports alongside the verified run ID and evaluated revision. Keep source coverage distinct from observed results, reject unknown or stale verified citations, and keep standing goals free of component ownership and execution results ([#697](https://github.com/fractalsynapse/arcnexus/issues/697)).

- Distinguish missing test ownership from ownership collisions, naming the source path and every conflicting component ID. Preserve catalog-derived owner selection and emitted suite paths, with regressions covering source/built parity, owners without suites, and invalid placement or metadata refused before filtering or execution ([#695](https://github.com/fractalsynapse/arcnexus/issues/695)).

- Report every uncovered or colliding path and all conflicting component IDs in deterministic Team-derived ownership diagnostics during architecture admission and specification checks. Validation remains read-only, ownership and supplier authority remain unchanged, and supplier requests grant no edit capability (#691).

- Return failed hosted checks with their complete provider logs to independent assessment and accountable repair, retaining checkpoints and the existing staging PR across restarts (#687).

### Added

- Add a local React preview for capacity provider setup and project selection using the shared frame and dialogs (#704).

- Serve the React web frame with Docker Compose and provision a private PostgreSQL service for migration work (#704).

- Add the local React web frame with a reusable Cordis UI plugin, named site schemes and a responsive command panel (#704).

- Create and edit reusable color schemes from the mockup header. Choose a site default for all pages and select individual panel overrides by name and swatches (#703).

- Preview configurable panels across the mockup, with per-page desktop layouts and mobile order, plus site and panel palettes with dark shades for every color family (#703).

- Preview production specialist reviews, exact release approval, merge and publication evidence, and failed-check incident follow-up for a pinned staging candidate (#703).

- Add an independent Release workspace with a verified staging revision selector, an included PR list, and a pinned candidate preview (#703).

- Propose milestone Release checkpoints and show four expandable stages of goal-level release evidence, including post-merge checks, in the Run mockup (#703).

- Propose OGSM governance and preview the link from Plan goal progress to Direction strategy and steward milestone measures (#703).

- Preview direct inbox repair routing for milestone review and release, and show Direction routing for final review and release in the Run mockup (#703).

- Propose configurable component activities and preview milestone ordering, on-request participation, and project-selected activities in the Architect component editor (#703).

- Add bottom Collapse controls and fullscreen Markdown reading and editing for component purpose and instructions (#703).

- Use the shared Form, Raw, and Changes editor for every captured operation and component in the Architect mockup (#703).

- Add a dedicated Purpose section above the operation settings in the `owner-tests.yaml` mockup form (#703).

- Record the decision to remove operation categories and preview the proposed YAML in the `owner-tests.yaml` mockup editor (#703).

- Share topic suggestions between the file explorer and Plan and Architect file editors. Add topics with Enter and reorder YAML arguments and selectors with drag handles and a visible insertion gap (#703).

- Record the draft architecture proposal to remove operation applicability and preview the YAML change in the `owner-tests.yaml` mockup editor (#703).

- Prototype a schema-validated Form editor for `owner-tests.yaml` with Raw YAML and live draft changes in the local mockup (#703).

- Version the mobile-first ArcNexus UI design mockup with refinement metrics, grouped tool calls, and local previews of the shared operator composer. Generate the Codex viewer preview from the current mockup source after each design revision. Refine Plan with distinct phase and Codex timing, a draft-preserving approval view, and a filter for changed files. Open detailed round metrics from an icon beside the footer state readout and format final responses as collapsible JSON. Reuse the file and approval views across Plan and Architect, and apply the shared metrics, expandable timeline and changes panels, delivery references, and active-agent steering to Run (#703).
- Add MDXEditor with a compact visual toolbar and syntax-highlighted Markdown source editing to mockup file pages (#703).

- Add `arcnexus refine [--rounds N]` through the shared Commands SDK and Workflow lifecycle: default to one round, preserve positive decimal counts exactly without a numeric ceiling, and run Planner, Architect and every captured approved goal in priority order each round. Retain one foreground project writer across sequential child sessions, with fresh staging authority at phase/task admission and the normal Director, steward, independent Reviewer and verified staging delivery path ([#615](https://github.com/fractalsynapse/arcnexus/issues/615)).
  Resume the first unfinished phase or goal with the same requested total, retaining exact proposals, approvals, answers, checkpoints and the captured Run inventory; reconcile uncertain effects and reuse successful children after an interrupted parent acknowledgement. Completed invocations permit fresh identities. Stream current round/phase, complete provider/tool observations and measurements through human output or ordered JSONL with one terminal result. Retain readable reports outside source and expose prior findings and profile-attributed time/token references to subsequent assessments; unknown usage, pricing and cost remain unknown.
  Implementation verification and staging delivery are distinct from the outstanding production `arcnexus refine --rounds 3` qualification: deterministic fixtures do not establish three consecutive live rounds with useful approved guide/code refinement and later consumption of prior findings. Staging integration is not a production release.

- Teach discriminating public-boundary testing, evidence-reference fixtures and owner-consistent supplier requests, and make every Architect update assess component purpose and activity instruction effectiveness against objectives, goals and run findings (#678).

- Expand all component purposes and activity operating procedures through the existing single-string builder, retain shared instructions once, and apply the architect-approved Workflow Implementation profile selection of `gpt-sol` (#672, #669).

- Use the same read-only formatting and lint commands for repository and owner scopes, with Git/Team selection, complete scope records and real tool configuration inside confinement (#615, #638).

- Select built test suites by declared tags and levels through the shared runner, with explicit native-test opt-in and literal metadata validation before execution; align existing suite metadata with catalog ownership (#615).

- Adopt exact approved architecture at the existing workspace/checkpoint boundaries once mapped handlers and commands are available; retain the original engineering base, accepted plan, answers and historical authority across restart (#615).

- Resolve reusable operation parameters from declared defaults, component configuration and selected activity bindings; enforce declared passing activity checks through the existing steward repair path (#615).

- Stream persisted host/provider observations through the task observer and human/JSONL CLI, retain exact requests and complete readable run timelines, and derive live elapsed-time and reported-token accounting per execution profile without inventing missing usage or pricing (#615).

- Document the efficiency foundation checklist, detailed prompt-authoring practices and proposed contract amendment for approved in-run architecture adoption, reusable activity checks, live events and continuous profile-aware time/token/cost optimization (#615).

- Discover other components through definition source references and optional authored summaries in the shared inspect and activation request, while preserving the acting component’s complete purpose and selected activity instructions (#615).

- Assess architecture with `architecture update`, retain exact human approval in the existing journal, and deliver prerequisite work and protected guide bytes through the normal task workflow (#631).

- Retain one project writer across nested sequential task sessions and recover their interrupted journals together (#628).

- Map standing goals and preserve human objectives with `arcnexus task plan`.
- Assess owner-free goals using evidence from the captured staging revision (#587).

### Fixed

- Supply final Reviewer history and citation repair through the existing complete retained-evidence file index, keeping all artifacts available without repeating the historical path catalog in each request (#684).

- Use the architect-approved `gpt-sol` profile for all activities previously mapped to `gpt-luna` or `gpt-terra` during qualification, preserving Astra research and the original instructions, operations, checks and acceptance (#668).

- Clarify Implementation guidance and host correction feedback to require explicit supplier requests for unfinished foreign prerequisites, linking matching accepted milestones, preserving secured work and acceptance, and refreshing affected required checks after supplier results (#681). Retained #668 delivery and three consecutive Plan -> Architect -> Run qualification rounds remain separate follow-up obligations.

- Refuse supplier requests that link another owner’s accepted milestone, return exact diagnostics to the caller, and resume retained invalid handoffs without Director replanning or discarded checkpoints (#678).

- Keep new research and clarification answers in caller-repair input identity, preserve holds for unchanged replies, and apply the approved Execution Testing `gpt-sol` profile trial (#675).

- Preserve the complete originating local-repair finding and its evidence from the canonical journal alongside later repair diagnostics in activity requests, retaining exact text and avoiding duplicate findings for a single rewind (#660).

- Recover secured checkpoints across compatible staging changes with Git's three-way merge and current ownership/activity validation, preserving real conflict diagnostics instead of rejecting every overlapping path (#615).

- Refresh elapsed measurements on ongoing observations and mark terminated unfinished activations with unknown duration, preserving reported usage and avoiding historical live stopwatches (#662).

- Keep the readable run timeline in canonical journal form, referencing complete raw artifacts while streaming full details, so reading it cannot embed its payload back into itself (#663).

- Remove unapproved request, research, Planner, citation, history and evidence-read caps, Git/CI timeouts, logging and warning-count overrides, and provider retry ceilings; require logged express human approval for quantitative limits. Reject inline lint configuration through an error rule without a warning-count gate (#658, #659).

- Expose earlier applicable repair targets to every steward activity so invalid fixtures return from Implementation to Testing, while redundant model self-repairs stay with their caller (#656, #657).

- Expose verified parent-checkpoint source after an acknowledged deletion through the existing mapped read refusal, enabling owned checked restoration without operator edits (#655).

- Index retained steward evidence instead of replaying every artifact reference; preserve current diagnostics, complete answers and explicit activation parity across handoffs (#650).

- Return unavailable activity repair targets to the caller before Workflow progression, using the shared target validator (#653).

- Preserve established Testing red after a mistaken passing prediction, requiring matching actual diagnostics and unchanged milestone authority (#652).

- Preserve completed activity and initial red evidence across local rewinds; repair mistaken expected-fail predictions after actual passes, preserving required-pass failures and a required current check (#651).

- Verify candidates with their locked dependency tree in the existing networkless confinement; retain prerequisite failures without counting them as expected failing tests (#649).

- Refresh steward check diagnostics after research and clarification handoffs while preserving complete answers and the original check expectation.

- Give Architect a compact prior-finding index linked to complete retained observations; keep expected human approval pauses out of technical failure findings.

- Link pending reusable research to its readable retained report before archival so later activities can retrieve the complete findings.

- Return successive invalid Planner, Reviewer and research-report responses to their calling activities, preserving approvals, candidate checks and citation-only decisions. Repeated unchanged findings retain a hold or optional research unavailability.

- Enable optional research with its approved read-only MCP tools while refusing effectful or unresolved research mappings (#645).

- Require JSON Architect replies explicitly and compare actor response findings independently of changing transcript paths, preserving exact diagnostics and checked progress (#637).

- Retain an empty transcript for silent native operations so their actual observations remain readable and reusable (#644).

- Reuse the latest failed check for unchanged validated inputs instead of launching it again; preserve its failure and rerun after input changes (#643).

- Refresh same-caller reply repair context from the latest check observations instead of directing later corrections at resolved failures (#642).

- Render MCP source reads literally with exact structured fields and explain full-content repair when refusing empty replacement anchors (#641).

- Give approved Architect prerequisite agents the implementation and delivery purpose while retaining the original task lookup and checkpoints (#639).

- Keep distinct Director response errors in the same repair loop and restore immutable pending-milestone ownership and acceptance from host state (#632).

- Reject empty, whitespace-only and decorative-star-only TypeScript documentation headers on classes, constructors, concrete methods and abstract methods; explanatory prose quality remains an independent review concern (#620).

- Return mapped check results directly to their caller, preserve unresolved expectations, reuse proven unchanged observations, and distinguish completed rewind targets before steward progression (#625).

- Keep completed work out of native Director revision prompts and responses while retaining the accepted plan and validation in the host (#617).

- Recognize checked supplier contributions when resuming a caller's failed check, so a remaining defect can be repaired locally without premature holding (#621).

- Return unsupported steward capability blocks to the caller for investigation, preserving checked edits and stopping unchanged rephrased assertions (#618).

- Retain the original review criterion when a supplier contribution has its own local measures (#611).

- Repair ordinary steward checks and self-review findings within the original milestone, preserving checkpoints and resuming the earliest affected activity without Director replanning (#615).

- Resume the interrupted goal in a standing round using the earlier goals’ recorded results (#609).

- Keep a steward active when its supplier request points to its own milestone (#607).

- Preserve an authorized queued check when a steward mentions it in its response (#594).

- Recover a secured, unpublished task checkpoint over disjoint staging changes under the same captured authority (#604).

- Clarify the checked-edit path when an editing steward is correcting a rejected candidate (#594).
- Reuse an independently reviewed check-only result when a standing round resumes (#594).

- Retry a temporary GitHub server error while observing a publication or its checks (#594).
- Recover when a steward mistakenly waits for an owner check that it already queued (#594).

- Feed revision-bound run observations back into goal planning, and preserve objective refinement and Planner recovery across repeated turns (#594).

- Include the retained question evidence when an activity pauses for a human answer (#587).

- Repair an invalid Reviewer evidence citation in the same assessment,
  preserving the candidate, criteria and captured check results (#579).

## [0.3.0]

### Added

- Let the Director, Reviewer and stewards request optional research in the
  active task and reuse component research reports (#554).
- Resume requesting agents with recorded answers and enforce activity-scoped
  local MCP tools for checked edits and other project operations (#562).

### Fixed

- Make exact terminal clarification answers available to the requesting activity
  and independent review as protected task evidence (#565).

## [0.2.0]

### Added

- Run a priority-ordered round of standing goals with bare `arcnexus task run`.
  Share one Team view and resume tasks from per-activity checkpoints (#522).

### Changed

- Use GPT Sol for Director planning and independent Reviewer assessment, and
  GPT Terra for steward testing across all components (#549).
- Require documentation headers on TypeScript abstract methods (#499).
- Expand regression coverage for Team ownership and for publishing the
  independently reviewed tree against its staging base (#544, #542).

### Fixed

- Recover the recorded steward check and its expected result if execution is
  interrupted before correction feedback is written (#533).
- Carry each correction finding directly into the assigned steward activity
  and keep Director correction plans scoped to the needed steps. Refresh cited
  assembly failures against the current checkpoint before correction (#537).
- Attach the measured owner check to a satisfied Director assessment in the
  host without requiring the model to reproduce its path (#548).
- Keep redundant passing expectations for already scheduled host checks
  out of the steward operation list (#545).
- Retry transient GitHub reads in the same task, including post-merge
  confirmation (#541).
- Reassess an unchanged candidate when verified owner evidence changes and
  stop repeated reviews with equivalent inputs (#539).
- Include the host's retained owner-check exit records in independent review
  and identify observations made after the candidate's last edit (#538).
- Let a steward repair a stale checked-edit hash or a repeated edit path before
  any proposed edit is applied (#534).

- Let stewards preview formatting with the installed formatter in their
  read-only sandbox (#536).

- Repair malformed steward replies in the current activity before performing
  proposed edits or checks (#534).

- Have the Director assess each standing goal using current staging and check
  evidence before deciding whether to plan work (#531).

- Reuse known staging commits during goal rounds and bound retries of remote
  staging reads (#529).

- Make prior check logs readable after task restart and provide stewards a
  host-generated diff for self-review (#525).

- Return an unexpected steward check exit and its log to the accountable owner
  through a correction milestone, and recheck before resuming (#518).

- Record optional owner tests as inapplicable when the current worktree has no
  suite for that owner. Required assembled checks still run (#514).

- Return invalid Director proposals with the exact diagnostic for one in-task
  repair before continuing from the accepted plan (#510).

- Keep post-review GitHub checks and staging merge evidence in host delivery,
  separate from steward acceptance (#503).

- Run steward-requested corrections before resuming the activity that needs
  them. Report a blocked revision when Direction leaves the required work
  behind the requester (#495).

## [0.1.2]

### Changed

- Move shared build and verification tools to strict TypeScript and reject
  tracked JavaScript in the specification check (#490).

## [0.1.1]

### Changed

- Run the shared GitHub verification actions on Node.js 24 while testing
  ArcNexus on Node.js 22 (#486).

## Earlier changelog entries

### Changed

- Reconcile retained GitHub publications before retrying `task run`. Reuse the
  accepted candidate, issue branch, and pull request after an interruption
  (#473).

- Run `task run` through the sequential Workflow, with live Codex activations,
  confined edits and checks, Reviewer corrections, and verified GitHub staging
  delivery (#460).

- Implement the read-only Cordis CLI inspection path (#458). Require a component
  and activity, resolve Director and Reviewer bindings, and print the complete
  shared model request with named task placeholders and source-labeled prompt sections.
  Limit the prompt to the selected activity and let Codex discover project guidance.
  Add a general `--json` option for structured output.

- Restore the app and plugin toolchain and run built suites in CI (#456). Pin Cordis
  and verify app composition through a compiled integration suite. Describe the proposed
  Workflow boundary between project planning, task execution and evidence.

- Define the Cordis restart architecture and initial operator CLI (#454). Move plugin
  contracts beside their owners, record the approved lock changes, and replace the old
  catalog and lifecycle guidance with one sequential host task path. Keep historical
  guides and evidence in Git. Propose a shared Agent interface for inspection and
  scoped director, steward and reviewer activations. Declare per-component
  activities and separate the CLI application from the shared Commands SDK.
  Propose Team for eligible steward and resource ownership views. Give Manager,
  Release, Architecture and Direction distinct stewardship. Make final
  Reviewer feedback return to Direction through the shared Agent loop and record
  the accepted Reviewer and learning contract. Verify the specification in CI
  and require the executable tooling checks once product source or tests exist.

- **A strategy map now states what is authoritative for the clean implementation** (#452):
  `docs/plans/strategy-map.md` gives the reading order — the model in `.arc/architecture`, then the locked
  contracts in `docs/interface`, then the two documents headed "Status: architecture, authoritative", then
  the accepted MVP direction, guidance, and the prescriptive foundation and release documents — and labels
  `docs/library` and `docs/acceptance` as ledger and evidence so a run record cannot be read as a
  requirement. It also records where the documentation contradicts the architecture rather than letting
  each session rediscover it: the delivery policy several contracts read but nothing defines, `measures`
  required with no field to author it in, the container types the project contract supersedes while the
  model still declares them, the preserved-history constraints the architecture-model contract orders
  deleted, the `release` activity most owners do not declare even though the plan template makes it the
  Integration Step, an execution profile nothing selects, ownership claims pointing at content the rebuild
  replaces, and two contradictions inside the authoritative documents themselves — a harness role the model
  does not declare, and the README's pointer to a CLI guide that conflicts with the gateway contract. The
  model's internal references are recorded as clean: the accurate reading is a coherent model aimed at the
  system being replaced, not a decaying one. Locked-versus-locked conflicts are quarantined as
  architect-only. This document states no counts, because quantities in a guide are read as authority and
  go stale on the next model edit; the rule is written into the document so it survives.

- **Catalog components now have one derived order, and it is a property of the architecture** (#394):
  `src/library/architecture/component-sequence.ts` emits every component exactly once — the single
  platform, then packages parent-before-child, then **every** component holding knowledge-root
  content, then the rest by the type layer `foundation → gateway → library → release`, ties broken by
  identifier. Each entry reports its phase and what it already waits on, so a placement can be
  challenged instead of the whole list; a second platform document and a dropped member are refused.
  The ranking exists because a prioritized walk of the catalog was previously the judgement of
  whoever was reading it. Nothing in the product consumes it yet except its own suite and the audit
  walk, and no `arcnexus audit sequence` surface is exposed: the ordering authority is the derivation,
  not a command.
- **The model root has one steward and a component no longer owns its own definition** (#447):
  `.arc/architecture` is claimed in one claim by `architecture-maintenance`, which now holds every
  profile directory, and implicit definition ownership is gone. Changing a profile is therefore an act
  of that steward, which is how the rule that candidate edits cannot grant new authority gets enforced
  rather than merely stated. Ownership overlap is judged per repository, so bound secondary
  repositories no longer collide with the primary tree.
- **Contract identity is content, not an ordinal** (#449 E1, E2, E4): revision ordinals are retired
  from the registry, contract headers and the checks that compared them; history entries identify
  themselves by digest. `docs/interface/` is now excluded from formatting because a formatter run had
  rewritten locked contracts three times, each of which silently changed their identity. Registry
  metadata is validated against the contracts it describes, so a recorded stage or scenario count that
  disagrees with the file is a finding rather than a silent mismatch.
- **The reserved workday surface refuses instead of pretending** (#449 C2, gateway GW-11):
  `workday start|stop|status` now exits 2 reporting that the self-directed loop is reserved for a
  future surface on the same plan machinery, and `pause|resume` report that one lane per project
  refuses while busy. The suites that had used those verbs as their way of _looking at_ state observe
  the delivered surfaces instead, or assert the refusal; `platform-execution.test.ts`'s startup probe
  no longer treats a reserved command as an entry point that can reach catalog loading, which is why it
  could not see the architecture refusal it was claiming to check.

- **The human-owned model now lives in the `.arc` knowledge root** (#394): the component, role,
  standard, operation, environment and profile definitions moved from top-level `architecture/` to
  `.arc/architecture/`, which is where `AGENTS.md`, `docs/charter.md` and the locked
  `arcnexus-foundation` and `arcnexus-project` contracts have always said they belong. Loader paths,
  component ownership declarations, shipped fixture trees and guidance references moved with them, so
  a project checkout keeps one knowledge root: `.arc/architecture/` for the human model,
  `.arc/plans/` and `.arc/learning/` for agent work. No contract file was edited to do this.
- **A local-only project may declare an environment without a remote URL** (#394):
  `workspace.primary.repository` is now optional, matching the TypeScript type that already marked it
  so. Absence means exactly that — attach from the source path with no managed clone and no invented
  origin — instead of failing validation with `must have required property 'repository'`.

- **Shipped test fixtures migrated to the current architecture** (#394): the `fixtures/*` catalogs were
  a full schema generation behind — role documents declaring activities at superseded versions,
  components authoring a `role`, operation documents carrying retired `probes`, environments in the old
  executable-recipe shape, containers and a maintenance owner missing entirely. Loading them now
  requires no retirement-era vocabulary, and the `experiments` suites that register them went from
  1 failing to 0.

- **`task status` reads, `task follow` streams** (#394): folding `status` into the following flag made
  the contract's read surface print event lines instead of the report document, so an operator asking
  what was outstanding got a transcript. A single read emits the document with its outstanding waits in
  stable owner/assignment/escalation order; JSONL arrives when following is asked for - the `follow`
  verb or `--follow`.

- **Admission validates the test profile it consumes** (#436, architect ruling 2026-11-12): a
  component's declared `testProfile` is now schema-checked when an assignment is resolved, not only
  when the catalog loads, so a captured or fabricated profile document in a stale shape is refused at
  the point it would grant executable test work. `assignment-scope`'s synthetic source had to be
  completed to the current shape (`adapter`, `outputRoot`, `preparation`) - the check caught a fixture
  that had been authoring an incomplete document.

- **An activity's model must resolve** (#394, ruling (B)): validation accepted an activity naming a
  profile no document declares. Because (B) makes `profile` a required statement on every activity,
  an unresolvable reference is now a load failure - `Unknown activity profile: <id>` - rather than
  routing work to a model that does not exist.
- **The activity-profile suite tests the current grammar** (#394): it had been authored against the
  retired `activityProfiles` map and against inheritance of activities a leaf never declared. It now
  proves that a component holds exactly the activities it declares, that a leaf's own model is
  resolved with the leaf as its source, that an explicit caller selection overrides every activity,
  and that a captured assignment keeps the profile contents it was authorized with.

- **Standards are now declarable on an activity, and one resolver decides what binds** (#394,
  architect ruling 2026-11-12): components, activities and roles may each declare standards; the set
  in force for one activation is their union, limited to ids the catalog knows. Assignment capture
  previously kept its own copy of that rule, so an inspection and a running agent could drift apart
  the moment an activity declared a standard - both now call `standardsInForce`.

- **Component ownership is now the only write authority** (#394, architect ruling 2026-11-12):
  `access.writeDirectories` was assigned exactly one value anywhere in the codebase - `[]` - so the
  directory-grant checks built on it could never fire, while `validateAccess` still _required_ the
  empty field on every component. Removed with it: `architecture/directory-grants.ts`,
  `architecture/permissions.ts` (`validateAccess`, `readOnlyAccess`, `preparePermissions` and the
  preparation class), the ownership loop that reported `Write directory outside ownership`, the
  `directoryGrants` catalog-view field, and the `check-permissions` experiment plus its script shim.
  `component.access` now carries derived **reads** only; writes come from `owns`, as invariant I2 of
  the architecture-model contract always said. The locked contract's module inventory was amended
  under this recorded instruction (registry revision 7, digest resynced after formatting).

- **Component validation errors now name the real fault** (#394, architect ruling on the activity
  model): a schema that selects its shape with `oneOf` previously reported every branch's complaints,
  so a component whose only defect was a missing activity field was also told that `parentId` and
  `owns` — the keys the chosen branch _requires_ — were unexpected. Validation still passes or fails
  against the whole schema; only the reported detail changed, by re-checking the single branch the
  value's `type` selects after a failure. `platform declaring owns` now reads
  `must NOT have additional properties (owns)` and an activity without a model reads
  `/activities/research: must have required property 'profile'`.

- **`task run` gains two sealed stances** (#394, architect rulings): `--plan` stops after direction so
  a plan can be read before anything is dispatched, and `--component <id> [--activity <a>]` works
  **in place** in the current checkout at current HEAD with no worktree and no branch switching,
  bypassing the director and verifier and never entering the delivery route. Both adopt the
  simulation connectivity interface, so issues, comments and pull requests are recorded locally
  through the same application lifecycle. `--activity` without `--component` fans out to every
  component holding that activity as N sequential activations, gated by a strictly clean tree and a
  check that the components' owned scopes do not overlap; a single component may run over uncommitted
  work that does not intersect its scope, and the block reads "in-place work in progress; commit or
  stash".
- **`inspect` names the position in the component slot** (#394): `director` and `verifier` are
  reserved identifiers beside component names, and there is no `--mode` flag; the inspected frame is
  rendered by the same generator that builds an activation's, so a preview cannot diverge from the
  run it describes.
- **One run readout** (#394): streaming `task run` and following `task status` emit the same JSONL
  event lines from one stored sequence, and `--async` prints a single summary object. The earlier
  pair of renderers - whole-report snapshots printed whenever bytes differed, and a separate follow
  projection - are gone.
- **`config migrate` is retired** (#394, architect ruling): configurations are not versioned, so the
  upgrade engine, its CLI surface and the version-selecting schemas are deleted; pin the installed
  arcnexus release to hold previous behaviour.

- **No configuration versioning** (#394, architect ruling): `config migrate` is retired and the
  version-upgrade engine is deleted; `config` reads and writes machine settings only and refuses
  `config migrate` by name. Schemas that accepted older component and operation versions are removed,
  so a configuration naming an unsupported version is a validation failure rather than a path kept
  alive. Pin the installed arcnexus version to hold previous behaviour.
- **Roles carry no activity** (#394, architect ruling): the `activity` field is removed from the role
  schema and every role file; a role is a reusable position and the component's activity names it.
- **Every component activity states all supported fields** (#394): `role`, `instructions`, `profile`
  and `operations` are required, so local direction and routing are explicit.
- **`inspect` names the position in the component slot** (#394, architect ruling): `director` and
  `verifier` are reserved identifiers beside component names, and `--mode` is gone.

- **Roles are activity-scoped positions; ownership is declared only by the component** (#394, architect-directed). The architecture model contract gains **I11**: a role declares the activities it performs and the standing detail individual to that position — responsibilities, instructions, standards, tool surface, execution profile — and is reusable by every component engaging it, so one `researcher` description serves research anywhere; ownership of files comes solely from a component, and a role grants no write scope. Roles map to activities: `researcher`, `technical-writer`, `designer`, `systems-engineer`, `tester`, `release-engineer`. In the direction contract, what I14 and DI-19 unify is the **mode** set (director, steward, verifier), not roles — the word role there would now mislead. The harness document is rewritten on the two axes: a **mode** selects an activity **sequence**, a **role** supplies each step's standing detail, and a plan declares its mode's sequence with only activities its component engages a role to hold — so a verifier's plan has no `implementation` bucket, replacing #389's role-wide rule that forced one. Contract currency: architecture-model revision 4, direction revision 5, digests and registry revisions resynced from the authored files; `validate --json` is `status: valid`. Implementing the role catalog and the mode-sequence validation rule is the remaining work under #394. (#394)

- **Both agent-authored `.arc` spaces now have a steward** (#391). `.arc/plans` is owned by
  `task-intake`, whose code authors and persists the director's plans, and `.arc/learning` is owned by `report`,
  whose stated purpose is projecting honest run, assignment and verification evidence **without changing
  authority** — which is exactly the charter rule that learning is history and proposals, never permission. The
  gap was latent rather than visible: `.arc/learning/` and `.arc/plans/` had no tracked files, so the per-file
  ownership pass had nothing to check, while the first agent that wrote there would be refused for having no
  owner — which is why every cycle record so far landed in application storage where the architect never reviews
  it. `catalog-ownership.test.ts` now asserts every space documented in `.arc/README.md` resolves to exactly one
  authored `owns` entry, observed red as `found none` before the declarations were added, and
  `.arc/learning/2026-11-11-cycle-9-reclamation-refusal.md` is the first real record: the verifier's refusal of a
  reclamation sweep that inferred abandonment from missing metadata, its cost, the pattern shared with #393 and
  #400 (a green result produced by absence rather than presence), the cheapest check that now encodes it, and a
  proposed standard left for the architect rather than adopted. (#391)

- **Successful preparation receipt publication discards superseded snapshot payloads for the same
  operation.** Receipts, the current snapshot, in-flight preparations, other operations’ snapshots,
  and retained execution evidence are preserved. (#404, behavior 2)

- **Terminal task output shows outstanding waits in stable order**, including the waiting owner,
  assignment, reason, and open step count. Resolved history remains explicit; output without
  outstanding waits and machine-readable reports remain unchanged. (#413)

- **Assembled verification requires a changelog change for source changes.** Whenever the
  candidate contains a path classified as source, it must also contain a `CHANGELOG.md` change.
  (#400; tracking #411)

- **Workspace operation scratch is reclaimed safely.** Terminal records remove their operation
  temporary roots and sibling configuration directories after operations stop; running records keep
  both. Abandoned scratch and retained workspaces can be reclaimed only with established resource
  identity and no live process owner, preserving existing cleanup guards. Activation journals,
  invocation logs and reports remain in application storage, and the private-home confinement
  redirect is unchanged. (#404)

- **A reasoned plan revision may carry its progress claims** (#407). `plan.update` refused any call
  that sent `revision` together with `updates`, so an agent that wanted to replan and record what it
  had already finished in one action was rejected outright — and nothing told it why: the sentence
  describing that rule had been removed from the tool description in `8cd40a5` while the enforcement
  stayed, and live cycle 5 (`9adfaefc`) ended `needs_attention` with all three milestones carrying
  `Plan revision requires reason and excludes progress updates`. A revision now requires only what
  the contract actually makes an invariant — an explanation — and claims sent in the same call apply
  **after** the replacement, so one call records the new plan and then the claims against it (two
  plan artifacts, versions incremented per persistence, because neither is silently folded away). A
  claim naming an item the revised plan lacks is still refused by the existing unknown-item path,
  with the accepted replan retained. The tool description now states the semantics positively
  instead of forbidding a payload shape. Three native-host acceptance cases pin replacement-with-
  claims, refusal without a reason, and rejection of a claim against an absent item; the bucket
  guard was confirmed **not** to be the trigger (no `Bucket order` diagnostic anywhere in the run).
  (#407)

- **Direction prompts show outstanding project waits before planning**, including each wait's owner,
  assignment, escalation reason, and open step count. Closed escalations and waits from other projects
  are excluded; prompts remain unchanged when no waits are outstanding. (#403)

- **Assignment reports show outstanding and resolved escalations**, retaining resolution history
  after an escalation is closed. (#398)

- **Run summaries include escalation counts when the run has escalations.** The run-scoped
  `outstandingEscalations` and `resolvedEscalations` counts summarise outstanding and resolved
  escalations; output for runs without escalations is unchanged. (#401)

- **The direction corpus is now a timed, metered benchmark.** `scripts/direction-benchmark.mjs` runs
  every scenario through `scripts/direction-probe.mjs` as a subprocess — one planning chain, no
  duplicated machinery — and prints the harness journal **while each activation is still running**
  (event count, tool calls, tokens in/out/reasoning), then a per-scenario and suite table with wall
  time, selected owners, questions, lint problems and a cache-reuse ratio. It bounds each scenario
  with a time limit and stops the activation rather than hanging. `npm run scope` makes it runnable
  from a sandboxed session. (#389)

**Measured result** (live model, 12 scenarios, clean tree at `136aa9c`, delegated scope): every
scenario reached a valid terminal state — 6 `ready`, 3 `architecture_change_required`,
3 `needs_clarification`, **no failures and no linter problems**. Suite wall time 1,569s; per scenario
90.5s–200.2s (median 127.5s). Across 510 harness events the director made 426 tool calls and emitted
36 messages, consuming 4,382,750 input tokens of which 3,706,368 were cache reads (84.6% reuse), with
18,582 output and 4,242 reasoning tokens. Cost remains dominated by context re-supply, not by
planning output: a single scenario used up to 700,948 input tokens to produce 2,508 output tokens.
One notice repeated on every activation: the harness deprecates `features.use_legacy_landlock`, which
our confinement passes explicitly. Evidence retained outside source at
`~/.local/share/arcnexus/benchmarks/direction-corpus-2026-11-10.json`. (#389)

- **Engineering commands can now run where confinement works** (foundation). Confinement puts each
  supervised command in a child cgroup, and under a sandbox that mounts `/sys/fs/cgroup` read-only
  that mkdir fails with `EROFS` — after which every `native-host` suite silently skips and the checks
  that exercise confinement, delivery-git and the real harness stop running anywhere but CI.
  `scripts/foundation/with-scope.mjs` (also `npm run scope -- <command>`) starts the command as a
  transient user service, which obtains cgroup delegation from the caller's own systemd user manager:
  no widened filesystem access, no elevated approval, caller environment and exit status forwarded,
  and a no-op when delegation is already present so nothing nests. With this, the operations
  preparation suites ran locally for the first time. See
  [scope-wrapped engineering commands](https://github.com/fractalsynapse/arcnexus/blob/d15188e84ff9d12dbe262d4395d0ca4bf2b94ae9/docs/foundation/scope-execution.md). (#389)

- **A failed dependency preparation no longer costs the whole toolchain.** Setup operations declare
  disposable outputs (`node_modules`, `.test-build`, `dist`) which were deleted _before_ the
  installer ran, so any environmental failure — unwritable npm cache, denied cgroup, lost network —
  left the workspace with an empty `node_modules` and no buildable toolchain, observed twice while
  diagnosing the sandbox issue above. Preparation now renames those outputs aside into an ignored
  `.prepared-stale/` (constant cost, no copy), discards the set-aside copy only once a replacement is
  verified, and puts it back if the rebuild fails; a failed run's partial outputs are replaced rather
  than merged, because they are not evidence. One native acceptance case proves the tree survives a
  failing installer. (#389)

- **Escalation is stored state, not error text** (coordination I9 entity kinds, CO-20). A blocked
  activation now opens an `escalation` entity carrying its reason, the goal identity and acceptance
  exactly as authorised, the plan revision the owner was executing, the checklist items still open
  with their activity buckets, and the evidence already gathered. `coordination-store/escalation-store.ts`
  owns open/read/close against the same authoritative database — no parallel projection — and the
  execution lane records the wait when an outcome is `blocked`, replays outstanding waits into the
  resuming owner's context as directive input, and closes them when the awaited work is admitted or
  the owner's delivery is verified. Repeating the same blocker does not stack entities, and closing
  one never rewrites its goal or acceptance. Five deterministic integration cases cover storage,
  replay across a reopened store, dedupe, resolution idempotency and closure by verified delivery. (#389)

- **One canonical activity vocabulary.** Five lists existed for one concept: roles declared
  `research, documentation, testing, implementation, review, release` (and the role JSON schema
  enumerated exactly those six); operations used the same six; `architecture/inspection.ts` kept a
  private list `research, document, design, implement, review, release`; the specification turn was
  labelled `design`, a name no role declares; the component JSON schema's `activityProfiles` keys
  enumerated a seven-name union of both; and the CLI gateway contract listed
  `direction … design … integration`. The consequences were real: `inspect <component> testing`
  was refused while `design` was accepted, so a checklist item could not be placed in the activity
  every role declares; an activity-profile override keyed to a name no plan can use (`design: sol`
  on the platform) was reachable only through the specification turn's private alias; and standards,
  operations and profiles keyed to one vocabulary silently missed work recorded under another.
  `architecture/activities.ts` now owns the names and their order; `inspection`, the turn-stage
  fold and catalog validation read it; the two JSON-schema enums are gone — a schema cannot import
  the list, so a duplicated enum is only drift waiting to happen, and the constraint now lives in
  code that also names the valid values as GW-20 requires; the dead `design: sol` override was
  removed; and the gateway contract's activity row matches the declared set. The specification turn
  maps to `documentation`, which already resolved to `sol`, so model selection is unchanged. No
  role or operation declaration was edited. (#389)

- Contract currency for the amended vocabulary: the CLI gateway contract's `activity` argument now
  names the six declared activities (retiring `direction`, `design` and `integration` as activity
  names, revision 4), and the direction contract states the director's model as an **execution
  profile, not an activity** (revision 4) — `direction` is a component. The registry's `revision`
  fields for five records lagged their contract headers (project, architecture-model,
  collaboration-provider, and the two amended above); one resync pass now derives every record's
  revision and digest from the authored file, which is what `validate` checks. (#389)

- Plans are **bucketed by activity and run in one order**. `validateProposedPlan` requires a plan to
  declare every activity its role supports — a plan that leaves out `review` has silently decided
  to skip work the role exists to do — in canonical order, and `updatePlan` refuses to advance an
  item while an earlier bucket holds work that is not terminal, naming the items it waits for. An
  activity with no checklist item remains declared: documentation and review run when listed even
  when nothing on the checklist forces them, and the independent verdict against the goal, not
  bucket closure, decides whether the work is done. (#389)

- The harness document gained **activities as the plan's spine**: role activity declarations, which today only gate operations and select standards, also define each chain — director research→documentation→implementation(plan and assignments)→review→release; steward research→documentation→design and testing→implementation→review→integration; verifier research→documentation→review→release(report); questions take the shortened chain. Planning buckets steps by activity, execution runs the buckets in canonical order so an activity's profile and standards apply to a coherent group, and a later bucket cannot open while an earlier one holds open items. Bucket completion is explicitly **not** work completion: acceptance remains the independent verdict against goal and criteria, so finishing every bucket without meeting the goal is a failure and revising a plan mid-flight is not a violation. Both genuine cycles are named — peer request suspends a bucket, runs the recipient's whole chain from its start and returns into the same bucket; review is a full activation returning to the accountable owner as a new activation rather than a note on the run that produced it — bounded by the existing turn and effect budgets rather than by rules about which activity may repeat. No new configuration: the role and activity definitions already in the catalog are the source. (#389)

- Added a **direction-stage probe** so the director can be exercised and scored across diverse goals without dispatching any agent (`scripts/direction-probe.mjs`, `scripts/direction-corpus.json`). It is a mirror, not a second engine: it drives the same `RunWorkspace.prepare` → `directionInput` → `policy` → `Direction.propose` chain and the host's own `AssignmentDispatch.apply` admission, then stops before any steward activation, tracking issue or push - so a plan the probe admits is a plan the lane would have admitted. `live` mode performs one confined source-read-only model activation; `replay` mode pushes a captured director result back through admission with no model call at all, making host-stage behaviour deterministic and cheap to re-test. Twelve scenarios cover the failure modes this project has actually hit or fears: empty acceptance, team fan-out, cross-component work, recursive handoff, ambiguity, missing authority, already-satisfied goals, blocked diagnosis, superseded requests, a large sequential refactor, demands for unavailable evidence, and unrelated work smuggled into one goal. A mechanical linter flags each one. Captures are written outside source. (#389)

- Cleanup batch 5, step 1 (reconciliation): **a verified merge that never reconciled is now finished by the next activation in that namespace.** `delivery-types.outstandingRoute()` answers the project-level question — a delivery in this project and environment that already holds a merge receipt but has not reached its recorded end — and `RunPublication` points the current activation at it before doing anything else. The provider is then asked by observation through the ordinary path, whose effects are idempotent: an actual commit, push and change return their recorded receipts and the merge reconciles against the real target rather than replaying. Only deliveries **past** a merge receipt are adopted, so a stranded unverified route cannot hijack a new run's engineering. This closes the hole #383 could not reach: that fix retains the pointer on the run that was refused, but the first live cycle proved a delivery can outlive its run — PR #382 landed on staging at `1fb48da7c8b0` while its delivery `5d31d3ba` still reported `integration: pending`, with nothing left to reconcile it. Six deterministic unit tests cover adoption, completed routes, the simulated release obligation, unverified work, namespace isolation and ordering. (#337)

- First live self-development cycle exposed two real defects in the completion path, now fixed. **A refused merge is not a finished delivery**: `RunPublication.advance()` cleared the run's `pendingPublication` pointer in its `finally` block even when the provider had declined to integrate — CI still running, review rules unmet — and `ProjectHost.completeTask()` then marked the task `completed` with the live delivery stranded at `integration: pending` and no pointer anywhere to resume it. `advance()` now reports whether the route actually completed via `routeComplete()`; the pointer is retained when it has not, so the next activation reconciles by observation through the ordinary path, and a task only reaches `completed` once its delivery route has genuinely integrated. Observed in the field: the runtime directed, dispatched a `report` assignment, assembled and independently verified a candidate, captured a live delivery, **opened PR #382 by itself**, and was then correctly refused by GitHub while CI ran — at which point the old code called it complete. (#337)

- Cleanup batch 3, step 3c (first half): **evidence is served by reference with full measurement, replacing the paging subsystem.** `report/evidence-pages.ts` (200) is deleted — it kept every artifact's body in memory and served pre-rendered windows. `report/evidence-set.ts` retains each artifact **once**, content-addressed on disk under the run's own directory, and advertises it by id, `sha256`, `bytes`, `lines` and `totalCharacters`; `referenced-evidence.ts` now _adopts_ the original bytes instead of copying them into a second store, and its dedupe map went with the copy. The published transport shape is preserved exactly — `nextOffset`, `complete`, bounded default page, and structured `rejected` payloads pointing at the manifest rather than exceptions an agent cannot act on — with `measures` (artifacts, reads, bytes) added beside it and written into the retained manifest, so the cost of a repeat-read loop becomes visible to the reader and to review instead of being hidden behind a window. The default page remains a transport convenience, **not a cap**: an explicit length serves as much as is asked for, and an offset at the end reads empty while an offset past the end is refused with its bounds. `session-turn-evidence`, `assignment-registry`, `recovery-evidence`, `execution-evidence`, `invocation-diagnostics`, `direction-context` and `verification-evidence` all moved to the reference set; no caller of the deleted module remains anywhere. 111 deterministic cases pass locally with zero failures. (#361)

- Cleanup batch 3, step 3b: **the per-stage re-check of the same bytes is gone.** `assignment/captured-verification.ts` (103) and `publisher/assembly-acceptance.ts` (46) are deleted, and `SessionVerification.final()` now runs the owner's declared verification once plus the host acceptance checks, with no `characterization-after` or `captured-acceptance` replay. Assembly also stops re-running each contribution's captured suites at the gate: verification I1 forbids per-owner re-verification, and the assembled candidate is already checked by the gate against its own bytes. Scope corrected against the code rather than the plan's wording: `assignment/refactor-checkpoint.ts` (35) is **retained** because it observes the passing baseline _before_ implementation — first evidence, not a re-check — and deleting it would have removed behavior-preservation evidence for refactors with nothing to replace it, which the simplification rule forbids. Expected-red checkpoints and their retained diagnostics are untouched (VI-9). VI-14's condition was checked by search: no caller of the deleted modules remains. (#361)

- Cleanup batch 4, step 4e — the withdrawn #363, now correctly ordered: **publication attests to the one verdict instead of reconstructing a second goal proof.** `DeliveryVerification.capture` reads the verdict recorded on the candidate, requiring `independent: true`, a digest that still matches exactly these bytes, and retained evidence; the run-stored `goalEvidence`/`goalCandidate` projection and its `finishTask` short-circuit are gone from both writers, and the historical `director-assessment` role can no longer satisfy delivery acceptance at all. The second assessment survives nowhere in the publication path: one gate, one reviewer covering engineering criteria and goal (verification I1, VI-1, VI-5, DE-13). The merge-time gate on the assembled tree is kept deliberately — it verifies a _different_ artifact from the one assembly checked, and its content-addressed reuse already makes the identical-tree case free. Red-first evidence: with the previous implementation and the new tests, **eleven** capture cases failed on `Task requires independent goal acceptance before delivery` and one accepted a self-declared assessment; with this change **102 pass / 0 fail / 0 skipped** across publisher, coordination-store, report, gateway CLI and catalog ownership. (#361, #366)

- The locked contracts' migration tables now carry a **Status** column, so they record what implementation has actually delivered instead of only what was planned. Delivery and execution move to revision 3, collaboration-provider to revision 2, at the architect's direction; each row is stamped by pull request and was verified against the files that exist rather than against intent — one publication route (#370), promotion deleted (#367), simulated twins and the provider receipt store retired (#368, #372), delivery status columns collapsed to one recorded merge identity (#371). Rows that remain not started stay visible as the plan, and the `delivery approve` row now records _why_ it cannot retire yet. No invariant, scenario or target was altered: operational status only. Registry digests recomputed and re-verified — 13 entries, 0 mismatches, strict parse clean. (#366)

- Batch 4d, provider store retired: **517 lines of simulated-provider ledger deleted** — `coordination-store/provider-store.ts` (135), `operations/simulated-pull-requests.ts` (267) and `operations/simulated-releases.ts` (115) — with no parallel state in their place. `operations/evidence-change-record.ts` derives the namespace's change state from the durable effects that produced it (opened head, gate observation, reviewer coverage, merged identity), and `operations/evidence-release.ts` returns release provenance as the effect result over real content-addressed artifacts. The effect journal already is a receipt store, so nothing duplicates it: an uncertain local computation reconciles as absent because it had no external side effect, while an interrupted merge is reconciled against the **actual Git ref** rather than a stored claim about it. `ProviderStore`, `simulated-pull-requests` and `simulated-releases` now have zero references in `src`, `tests` or the component catalog, satisfying delivery DE-14's "leaves no caller". The isolation suite reads the captured evidence package instead of a provider database — the source that actually holds the record since batch 4c. (#366)

- Batch 4d, first cut: **one recorded merge identity instead of three status columns.** `DeliveryRecord` carried `delivery: retained|committed|pushed`, `integration: not_requested|pending|merged` and `publication: not_requested|released` alongside a milestone receipt map — four representations of facts the provider already returned. The record now holds `route?: { head, receipt, integratedAt, released }`, written once when the provider returns the merge identity, and every other view derives from it through one pure `deliveryStatus()` helper; `routeComplete()` replaces four scattered `publication === 'released' || (mode === 'live' && integration === 'merged')` tests, which is also where the simulated-only release vocabulary stopped leaking into control flow. Ordering and authorization wording is preserved so the contract's own acceptance language still matches, the merge head now travels from the effect result into the record instead of being re-read at every use, and a live release attempt stays prohibited. Nine test files moved to the derived views; the store's ordering, idempotency and release-prohibition cases still assert the same rules. 99 pass / 0 fail / 0 skipped locally. (#366)

- Batch 4c complete: **one publication route.** `live-publication.ts` (204) and `simulation-publication.ts` (173) are replaced by a single `Publication` engine plus two providers — `GitHubPublicationProvider` (real objects, remote refs, provider CI and review rules as truth) and `EvidencePublicationProvider` (actual Git, the gate's real check results, a captured change record and locally recorded release provenance, with no remote to call). Sequence, approval, policy validation and failure blocking now exist once. Release is a provider-**declared action**, not an engine branch, so no `isSimulation` test enters the route and collaboration invariant I2 holds; live declares no release step because production release remains the human gate. The three native publication suites were converted to construct the engine with a provider rather than deleted or stubbed. (#366)

- Batch 4c, merge protocol: the integration sequence that decides whether bytes may move is now written once. Live and simulated publication each carried their own copy of the same dance — observe requirements, build the merge commit without moving the target, verify the **assembled** tree independently because a merge commit is a different tree from the candidate the assembly gate checked, require a pass backed by evidence, re-observe the target in case it moved while verification ran, re-assert authorization, compare-and-swap. `operations/merge-protocol.ts` holds that ordering; each provider supplies `gates`, `assemble` and `integrate` plus optional journaling hooks, so the simulated provider still records merge-in-progress, the verified assembled tree and a refusal that leaves `merged: false` on the receipt. Placed in `operations` rather than `publisher` because the simulated provider lives there — the compiler caught an import that would have made a lower layer depend on a higher one. Five new deterministic unit tests drive the protocol with a recording adapter and cover: ordering including the re-observation between verification and swap, a failed assembled check refusing without integrating, a target moved before assembly, a target moved during verification, and a pass carrying no evidence being an error rather than a silent green. This single-sources a safety property rather than shrinking line counts. (#366)

- Batch 4c, publication gate: simulation no longer approves its own review. `SimulationPublication` used to emit a `pull-request.review` effect carrying `decision: 'approved'`, and `SimulatedPullRequests` labelled it `reviewSimulation: true` — a synthetic provider review that the code itself documented as explicit. The merge gate now requires what the verification contract requires: the one independent gate, run with reviewer coverage, whose own reviewer evidence is captured on the pull-request record (`reviewerEvidence`). The review operation, its grant and its intent validation are deleted; a check that passes while carrying only the candidate's own record can no longer satisfy the gate, and that negative case is now tested. The simulated check also runs with `independent: true`, so the publication gate is the same verdict the assembly gate produced rather than a second weaker pass. Zero references to the synthetic review remain in `src` or `tests`. (#366)

- Batch 4c, collaboration provider: simulation now runs on the **evidence package** instead of an imaginary remote. The host's `UpstreamProvider` for `mode: 'simulation'` is `EvidencePackageUpstream`, and `simulated-upstream.ts` (100 lines) plus its fake-state database usage in the collaboration path are gone. The replacement keeps every guarantee the deleted code was checked for — idempotent apply with receipt reuse, begun-but-unreconciled work reading as `unknown` rather than `absent`, refusal to replay unreconciled work, idempotency-identity conflicts rejected, comments and closures required to reference an issue the package actually captured, and stale closures rejected against the captured revision — and makes isolation structural: no HTTP client, no credential, one namespace per package. `provider-store.ts` remains only for the publication twins. 23 pass locally across the evidence-package, upstream-execution and collaboration-progress suites, with the recovery and cancellation cases converted rather than removed; `validate` exit `0`. (#366)

- Answered the architect's question in the affirmative: `--simulate` **stays**. Simulation keeps its mode, so retiring its selector would leave a lifecycle with no way to reach it. The CLI gateway contract is revised to revision 3 and now delivers `task run --simulate`, selecting the evidence-package collaboration provider — the real lifecycle with no upstream. It is removed from the rejected-option list and from the retired-command table, and GW-21 asserts the flag cannot be chosen by an agent mid-run. Added the proposed **collaboration-provider** contract: the seam the architect wants to keep for future forges — four operations (tracking, comment, review, release) with two providers, `github` and `evidence-package`, one engine, and the rule that simulation captures rather than imitates: real issue text, real diff, real check results, real verdict, and no upstream client to refuse. (#366)

- Cleanup batch 4, slice 4a+4b: simulation-to-live promotion is **deleted**, not redirected. Gone: `delivery promote` and `delivery publish` CLI commands, `ExecutionControls.promote`, `promotion-control.ts`, `run-promotion.ts` (236), `run-continuation`'s promotion branches, `promotion-review.ts` (131), `promotion-recovery.ts` (46), `operations/promotion-assembly.ts` (200), and the four suites that exercised them (~700 test lines). The shared `PromotionFixture` is renamed `PublicationFixture`, because a promotion-named fixture in a tree with no promotion is exactly the legacy vocabulary that should not survive. Authorized by three locked contracts — the MVP plan defers promotion qualification, the delivery contract requires one publication route, the release contract keeps container and runner targets reserved. Publication itself is unaffected: the host advances it automatically, and `delivery approve` stays because the publish-delivery operation carries no `automaticMerge` grant, so it is currently the only way a human records approval for a candidate revision. Found and recorded before cutting: `delivery approve` and `delivery publish` are listed as retired in the gateway contract but **cannot retire yet**, because `task answer` resolves run questions only and `DeliveryResources.approve` is the sole path that records a human approval for a candidate revision, which publication requires. Retiring them now would strand the human gate rather than unify the route. (#366)

- Split the CI gate into tiers so a pull request stops waiting on the slowest one. Measured on a recent run: 36m46s total, of which native host qualification is 21m20s, the deterministic built-program suite 13m40s, and all statics about two minutes. Development PRs now run statics plus the deterministic suite (`native: false`); the native tier gates staging pushes, main, published releases, and a new nightly/manual dispatch that qualifies `staging` explicitly. No suite is deleted and no tier is dropped overall — a change still cannot reach staging without native qualification — but the time to first real error drops from about 37 minutes to about 16. The release workflow test that required the native step to be unconditional now requires it to be caller-selected with a `true` default and present on staging, main, releases and nightly, so native coverage cannot vanish — it can only be deferred one tier. (#364)

- Cleanup batch 3, step 3a: the acceptance path now carries one content-addressed verdict instead of a mitigation cache. `DeliveryChecks` records a `verdict` bound to the candidate digest and the captured input key, exposes it as a readable `verdict(head, independent)` rather than an internal `retained()` reuse of a re-run, and goal acceptance reads that verdict instead of calling the gate again. The reuse rule moved out of a ten-clause inline boolean into a named pure predicate, `verdictAgrees`, so the single-gate semantics are testable on their own: identical bytes and inputs reuse, any change to source, authority, environment, goal or accountable acceptance invalidates, a verdict without reviewer coverage is never reused by a gate that requires it, and a verdict whose workspace, evidence or artifacts vanished is invalid rather than trusted. The `acceptedChecks` field is gone. Six deterministic unit tests anchor VI-5 and VI-6; the native gate suites that exercise the path end-to-end are skipped locally and reported by CI (#361).

- Locked the release contract with the architect's answers, verified against npm's own documentation: the unscoped name `arcnexus` is supported and currently free on the registry (unscoped packages are always public and need only an npm account), versions are plain `<major>.<minor>.<patch>` with **no `v` prefix** so tag, manifest and published version are one identical string, publication runs from a released tag through npm trusted publishing on GitHub-hosted runners with no long-lived token in repository secrets, and a release is not verified until the published package has been installed from the registry into a clean prefix on a machine that never had the repository. Two operational constraints are recorded because they change the order of setup: a new trusted publisher expires unless its first publish succeeds within two days, and trusted publishing does not support self-hosted runners. Post-release verification is required; the reading of that requirement is flagged in the contract for correction. Active targets are the CLI tag and the npm package; container, connected-runner and installer targets stay reserved as policy data with no build step, CI job or stub (#360).
- Locked the delivery contract and proposed **release**, with the architect's scope correction applied: publication today is the CLI plus an **npm package**, and container, connected-runner and Debian/RPM installer targets stay **reserved as policy data** rather than becoming code, CI jobs or stubs. Delivery now states that the provider performs the merge and returns its identity, that the only human gates are a production release and a blocking question needing an answer or external action — so an uncertain upstream outcome is reconciled by observation before it can become a gate — and that agents never run a publish themselves. The release contract adds the packaging guarantees that matter for a public npm target: no install or postinstall scripts, no network at install time and no bundled harness, publication only from a released tag with its commit and package integrity recorded, an engine range that fails with the range named, and eleven invariants with sixteen scenarios (#360).
- Proposed the **delivery** contract, the only component that talks to an upstream, written against the defect that actually ended the last real attempt: the publisher chose the candidate from a verification checkout as its publication parent instead of the retained assembly base, producing a pull request with the wrong ancestry, and the existing regression missed it because it was built from an assignment-shaped record. The contract fixes the engineering baseline as the retained assembly base and requires its regressions to use the actual production assembled record; makes staging integration automatic with production release as the only human gate and no configuration that turns the gate into a merge; requires one publication route, observed rather than assumed upstream effects, one recorded merge identity, and release verification that is live or nothing. It retires the promotion subsystem, the simulated twin engine, the provider receipt store and the external-effect ledger — ~3,693 lines toward 900-1,200 — with sixteen scenarios (#358).

- Locked the verification contract at revision 2 with the architect's rejection of caps: the first system imposes **no size, count, attempt or duration limits** because limits have historically cost time and lost work. Evidence bundles are assembled in full with artefacts carried by reference and read on demand, every bundle is measured (bytes, item count, largest contributors, reviewer token use) so a future limit can be placed on evidence rather than instinct, and an external harness that cannot accept an input becomes an `unavailable` check with its byte count instead of trimmed content. Replacing the paging subsystem with references removes the 56,273-repeat-call pathology without removing any information (#357).

- Locked the direction contract and proposed **verification**. Direction now states that staging integration is an ordinary automatic milestone completed when checks, CI and any configured review requirement pass, and that only production release — protected-branch merge, tag, publication, deploy — awaits a human gate; a locked-contract conflict inserts a change-request gate into the plan so the blocked decision is visible; and the `stewardship` directive shape is reserved rather than deferred silently. The proposed verification contract fixes one meaning of `passed`: a single checklist run on the assembled candidate, one independent reviewer covering engineering criteria and goal acceptance, evidence bounded where it is produced with an over-cap bundle reported against the producer instead of paged or truncated, digest-keyed reuse, content-addressed verdicts, and expected-red regressions counted as passing verification. It retires the per-owner re-verification chain, the promotion review, the characterization re-check and the paging readers — ~2,156 lines toward 600-800 — with sixteen scenarios (#357).

- Proposed the **direction** library contract: plan generation from the locked template, owner selection from a bounded catalog index, deterministic sequencing where a request becomes the preceding milestone, correction as an ordinary next milestone, the task/workday directive seam, clarification gates, and a pre-admission contract check that turns a locked-clause conflict into a change-request gate instead of a milestone. It fixes what direction must never do — it orders work, it does not execute, judge, publish or store it — and maps ~2,456 lines scattered across five components (admission, retirement, required work, run and workday selection, collaborative dispatch, a second workday planner, a ~2,500-character prohibition paragraph) toward roughly 800 lines of planning with sixteen acceptance scenarios (#355).

- Contract enforcement is now code, not intent. `arcnexus validate` reads `docs/interface/registry.yaml` at the validated revision and recomputes every recorded contract digest, reporting stable findings for a mismatch, a locked record without acceptance or digest, a missing file or an unknown stage; a project with no registry declares nothing and stays valid. Checked edits are refused before ownership is consulted when the target is a locked contract — so a component owning its own contract still cannot edit it while locked — and the registry itself is refused while anything is locked. Locks are captured from the run's base revision, so editing the registry inside a workspace unlocks nothing for the run that did it; the rejection names the contract and returns the counter guidance instead of a bare error. Six new suites cover each finding code and each refusal case, and the new check immediately caught a duplicate top-level key in the registry that strict YAML parsing rejects (#353).

- Locked the execution contract at revision 2 with the architect's answers: bubblewrap in-process is the only required confinement mechanism while the container stays an opt-in deployment seam, and the lane, workspace and confinement interfaces must not preclude a background host running several goals at once (new invariant I14 with scenario EX-19, which forbids process-global lane state); the lane belongs to execution and plan ordering to direction; harness state stays per activation so one activation cannot inherit another's thread history. Six locked contracts plus the protocol now stand between the gateway and durable memory (#352).

- Locked the coordination contract and proposed **execution**. Coordination records the architect's answers with one amendment: a goal is identified by the **digest of its text**, the store is authoritative with the committed plan as a deterministic render, per-goal retention removes only regenerable caches and never authored evidence, and entities plus events — fourteen invariants and nineteen scenarios retiring seven databases, three lock files, ten JSON mirrors, 101 state literals and the 4,288-line recovery subsystem. The proposed execution contract fixes the lane, workspace, checked edit, activation, operation execution, confinement, snapshot, assembly, cancellation and progress services, carries the locked-contract refusal that gives the whole walk its teeth, requires one context generator shared with `inspect`, and maps the daemon, scheduler, promotion, twin transports and rescue modules to deletion — 14,941 lines across five absorbed components toward roughly 4,000 (#352).

- Locked the architecture-model library contract and opened the coordination contract. The protocol now records the architect's ownership rule — each contract file belongs to the component it describes, held by architecture-maintenance until that component exists — and `docs/interface/arcnexus-foundation.md` and `arcnexus-cli-gateway.md` moved to the foundation and CLI owners accordingly. The proposed **coordination** contract fixes durable memory: one store per project with a single writer, nine entity kinds, eighteen state literals replacing 101, derived reports instead of co-written projections, gates and requests as records rather than statuses, recorded measures, and sixteen scenarios that retire seven databases, three lock files, ten JSON mirrors and the 4,288-line recovery subsystem (#351).

- Opened the libraries stage with the proposed **architecture-model** contract: the catalog, ownership, import boundary, validation, admission capture, bounded activity context, operation resolution, bindings and change proposals that every other component reads. It absorbs `guidance-validation`, deletes the eight migration modules, the v4/v5 readers and the legacy schema families along with the architecture constraints that currently make deleting them a policy violation, and takes the component from 49 files and 5,754 lines to about ten modules and 1,200–1,400. It also adds the two checks that turn the contract walk into enforcement: locked-contract digest verification in validation, and refusal of any checked edit targeting a locked contract without recorded human authority. Sixteen acceptance scenarios (#349).

- Locked the CLI gateway contract at revision 2 with the architect's decisions: `arcnexus inspect [project] [component] [activity]` previews the complete generated agent context through the **same generator a live activation uses**, with named placeholders where runtime data would go and no model call, host start or state write; per-command options now live with their commands and only `--json`, `--help` and `--version` are global; `plan show` folded into `task status` under a new one-fact-one-command invariant; and foreground `task run` prompts at human gates while `--async` never does. Twenty acceptance scenarios now anchor the gateway cleanup (#347).

- Lock the contract protocol and the Project and Foundation contracts, and add the proposed CLI gateway contract: 13 delivered subcommands, 4 reserved names, 8 retired command families, 15 accepted options, a bounded output and exit-code contract, and 14 acceptance scenarios that become the tests driving cleanup. Agents must now validate any codebase-changing request against the relevant contracts and counter a conflicting request to the architect before acting — stated in the protocol, `AGENTS.md`, the release procedure and the plan template. Work branches become `<issue>-<description>`: a branch names the work, never the tool performing it (#345).

- Start the contract-first pass: `docs/interface/` records component interfaces with `draft` → `proposed` → `locked` stages, where a locked interface changes only on recorded human authority and its acceptance scenarios drive the later cleanup. Added the contract protocol, the **Project** contract (replacing the platform and package pair along with composition profiles, environment configuration and portfolio registration) and the **Foundation** contract (stable commands, quality rules, generated-output policy, one build route), both submitted as `proposed` for the architect to lock, plus a registry recording stage, revision and digest. Charter and guidance adopt Project and point to the protocol without duplicating it (#345).

- Record the accepted MVP architecture and the `.arc` knowledge structure: architecture, plans and learning separated by author; goals planned by the director as sequential single-owner milestones from a shared plan template; the five Steps as the only activity vocabulary with per-activity standards and execution profiles; one store, one process, one verification gate, one publication route and one configuration version; a task/workday seam; and `verify-release` defined against live CI/CD and hosted acceptance. Documentation and direction only — the runtime still behaves as described below, and no cycle is claimed. Guidance no longer conflicts with stating acceptance as a failing test before a behaviour change (#343).

- Align shared agent skills with Scaffold and keep ArcNexus guidance and its reference experiment in project-owned skills (#341).

- Reuse an explicitly linked accepted supplier assignment without copying its objective or acceptance criteria verbatim; preserve its owner, contract and workflow, validate identity, owner, run membership, replay and cycles, and create separate assignments for distinct work. Cross-owner edit rejections guide stewards to inspect assignment evidence and link matching work, keeping accepted intent distinct from verified delivery (#339).

- Focus the MVP on fresh real task delivery through staging, with canonical director, ownership and contribution-routing rules and deferred historical recovery (#337).

### Fixed

- Publish assembled task changes from their independently reviewed engineering baseline instead of the architectural revision or verification checkout (#337).

- Qualify complete director catalog paging instead of rejecting catalog growth against an obsolete inline-prompt size assertion (#325).

- Wait for observed host readiness and preserve caller cancellation across task, workday, and delivery controls instead of failing slow startup after a fixed window (#285).

- Resume settled promotion check failures without recreating tracking or assembly, retain actionable diagnostics, and release failed dependency-cache builds for ordinary retry (#319).

- Use one assembled verification and correction loop for steward contributions and the task goal; reuse unchanged acceptance during publication, preserve ownership, and route peer feedback through existing requests (#312).

- Share authoritative execution evidence across direction, engineering, recovery and verification, preserving caller input, dependency identities and terminal pagination (#308).

- Route actionable failed change reviews into the existing implementation correction checkpoint without accepting incomplete work (#309).

- Retire settled obsolete dependency work without requiring its failed supplier to be resumable, while preserving execution and uncertainty checks (#304).

- Retire obsolete dependency requests through ordinary director admission while preserving shared work, checkpoints and history (#275).

- Reclaim terminal dependency copies automatically and bound evidence retention with a configurable ceiling and oldest-first expiration to 50%, preserving active work and pending deliveries (#302).

- Let engineering stewards retrieve complete retained operation diagnostics through the existing assignment evidence capability (#290).

- Retire stale routing failure receipts and recognize reconciled routing during validated resume, preserving loop and uncertain-operation checks (#296).

- Preserve complete large evidence responses and fragmented Unicode over the shared MCP bridge (#294).

- Use canonical repository templates for readable live and simulated issues and PRs, preserving retry identities and separate verification evidence (#293).

- Temporarily use Sol for research, direction and independent review, with recorded host substitutions for retained testing runs (#291).

- Use the verified candidate test baseline while preserving captured check authority and current implementation (#287).

- Remove the evidence reader size ceiling so agents can request complete artifacts without repeated rejected reads (#286).

- Accept architect feedback on safely paused tasks through the existing answer control (#283).
- Keep verification and recovery indexes compact while retaining detailed evidence as independently readable artifacts (#279).

- Observe native test host shutdown without racing process disappearance (#280).

- Keep worker regression checkpoints as review evidence so incidental test corrections do not redefine product acceptance (#273).

### Changed

- Reserve research for substantive questions; keep routine code discovery and evidence lookup within the engineering activity that needs them (#277).

- Require verified director/steward self-repair within existing authority as part of the self-development lifecycle (#275).

- Reuse settled dependency preparation across task/workday workspaces while keeping installed dependencies read-only and build outputs isolated (#268).

- Recover retained tasks through the installed runtime and one host launcher, recording runtime transitions without per-run supervisor copies (#266).

### Added

- Select inherited steward activity profiles per model turn while preserving one workflow, captured authority and separate independent verification (#277).

- Publish each steward’s verified development branch through staging in delivery order, retain branch ancestry across dependencies, and reuse completed workday deliveries (#248).

- Archive historical runtime indexes in application evidence storage and remove their maintained repository copies (#250).

- Give independent publication reviewers access to the captured assembled check outputs and supplier evidence (#249).

- Snapshot GitHub staging when a simulation starts. Each steward works on its own development branch, and the host rejects incompatible baselines before dispatch (#247, #248).

- Pin real promotion to the GitHub target branch revision and require its publication grant before admitting live work. Refuse a merge that would import unreviewed base history (#247).

- Rank the complete eligible steward catalog for task direction. Starting teams follow the goal, and committed inbox activity wakes an idle scheduler without repeated catalog scans (#148, #242).
- Accept all component-owned file types at specification checkpoints while still requiring classified documentation and regression evidence. Show directors which failed assignments can resume, and let stewards correct missing final checklist evidence (#243, #245, #246).

- Return incompatible existing-supplier requests to the steward for correction before any inbox action commits (#241).

- Let task directors explicitly replace diagnosed failed change assignments. Preserve predecessor evidence, correlated requests and original criteria through verified successor delivery (#235).

- Keep a rejected stewardship decision and its evidence with the scheduled owner so unrelated workday activations can proceed (#240).

- Validate unused standards during architecture validation and reuse each standard across its inheriting stewards (#148).

- Identify the accountable steward when a checked edit crosses ownership and guide the requester through an inbox handoff without granting writes. Remove assignment file lists: only the accountable component steward selects implementation files (#239).

- Migrate platform or package registrations to compatible existing repositories through supervised materialization without pushing or modifying the original checkout (#238).

- Persist the complete director decision and workflow checkpoint atomically before dispatching its assignments (#235).

- Fetch locked HTTPS dependencies serially with curl, cache their archives locally, and install offline with npm integrity checks inside confinement (#237).

- Keep collaboration acceptance portable inside steward confinement by separating catalog fixtures from native host setup, without adding skipped checks (#236).

- Project dependency waits and verified/blocked assignment milestones onto authorized tracking issues with durable, nonduplicating recovery (#233).

- Expose current-run assignment intent through read-only evidence so stewards can discover and deliberately link existing work without private checkpoint access (#231).

- Expose hash-validated same-run investigation artifacts through the independent verifier manifest, preserving explicit missing evidence and rejecting foreign or altered files (#220).

- Index full verification command logs as separate immutable artifacts so reviewers can retrieve relevant output without scanning unrelated logs (#219).

- Return corrective feedback for invalid evidence artifact requests without terminating review or exposing foreign content (#218).

- Share typed equality filters across platform and package lists, including explicit package namespace selection (#148).

- Retain structured operation stdout separately from diagnostic warnings, preserving complete checked-edit proposals and supervised output bounds (#217).

- Consolidate preparation, cleanup, status and following under workspace services, removing the duplicate gateway execution path while preserving historical readers and detach-only following (#148).

- Preserve captured execution progress and event-sensitive revisions in workspace resource views without exposing raw harness records (#216).

- Apply complete retained operation edit proposals by invocation reference through the checked edit tool, avoiding truncated formatter JSON while preserving source-write enforcement (#214).

- Return application-settings revisions and reject stale service updates under exclusive persistence ownership, preserving environment overrides and simple config commands (#213).

- Check captured mandatory source quality before freezing behavioral regressions, retaining specification correction without weakening frozen-test authority (#212).

- Give research/review assignments pinned current-run checkpoint, checked-edit and operation evidence through a read-only MCP capability, including director and caller clarification (#207).

- Queue simulation promotion under fresh real-target authority with independent target and goal verification, retained source provenance, and existing live publication gates (#148).

- Explain supplier-assignment identities and retain invalid links as actionable dependency blockers without stopping unrelated work (#209).

- Retain reviewed candidate record identities and revalidate original delivery attribution and independent evidence before promotion (#148).

- Classify host IPC admission tests in native qualification and detect direct socket factories before they can break confined steward baselines (#208).

- Assemble attributed simulation changes against a current target without importing unrelated baseline history or changing source branches; retain conflicts for inspection (#148).

- Show current frozen regression paths and hashes on every steward turn, with explicit guidance for additional tests without weakening checked edits (#206).

- Package an immutable headless container supervisor with scoped startup delegation, capability-free init and execution, qualified native confinement and graceful project-host drain (#148).

- Reject malformed checked-edit requests with corrective feedback before any source mutation, while retaining fatal authority and recovery failures (#205).

- Drain managed execution and persist interruption on host shutdown without falsely rejecting dependent work (#148).

- Connect live delivery commit, fresh verification, push and GitHub PR creation to the coordinator with durable effect reuse, refreshable provider gates and independently verified exact-target staging integration (#148).

- Manage platform standards through checked create/update/remove configuration transactions with stale-revision and reference protection (#148).
- Return observed failing checks to stewards despite diagnostic prefixes while retaining fatal mandatory verification, cancellation and uncertain execution (#203, #210).
- Add isolated, supervised GitHub delivery transport for verified host commits with exact-head recovery and scoped credentials (#148).
- Create/remove executable components through validated configuration transactions and observe exact-head GitHub PR readiness without conflating approval, review and CI (#148).

- Prepare locked dependencies sequentially before confined offline installation and identify failed operations with retained diagnostic logs (#148).

- Add durable simulated Git/PR/release publication, delivery inspection and revision approval, and confined read-only dependency downloads with native bypass qualification (#148).

- Route simulated tasks/workdays through isolated repositories and assignment-bound collaboration, direct workday setup, and retain revision-bound verified deliveries before publication (#148).

- Add durable environment-bound collaboration intents, conservative upstream recovery, and GitHub/simulated issue adapters for the pending managed lifecycle (#148).

- Update registered component, platform and package definitions through recoverable configuration commits without editing caller checkouts (#197).

- Clean up eligible package workspaces outside a checkout while retaining unfinished work and execution evidence (#195).

- Prepare registered package workspaces outside a checkout through shared services and exclusive repository ownership (#191).

- Expose complete committed platform standard list/get resources, including unused guidance (#187).

- Read registered package components through shared list/get services with safe projections, filters, cursors and revision tokens (#173).

- Target configuration migration at registered platforms or packages from outside a checkout (#167).

- Expose read-only workspace list/get/follow resources with revision tokens and package targeting (#160).

- Start registered workdays and control retained identities from outside a checkout; status reads no longer start a host (#148).

- Manage retained tasks by identity, submit asynchronously or target registered packages, and recover through hash-validated captured supervisors (#148).

- Query and follow retained tasks and workdays without a checkout or running host (#148).

- Inspect registered package architecture and prompt context without starting engineering (#148).

- Target registered or local packages with `test inspect/run` and explicit component selection through the shared test executor (#148).

- Materialize existing repositories into the project volume with supervised Git, recoverable registration, and local-only repository identity (#148).

- Register existing platforms and packages in a persistent project volume with qualified identities and non-destructive removal (#148).

- Migrate active component standards to schema six while preserving historical pattern evidence (#148).

- Include tracked agent guidance findings in architectural validation without requiring optional skills (#148).

- Validate minimal version-five component declarations with inherited policies, derived ownership and file classification, shared operation plans, and checked-edit runtime foundations (#109).

- Run prompt-driven tasks and persistent workdays with dynamic owner assignments and retained candidate evidence (#78).

- Derive component ownership, package identity, standards and contracts from version-four definitions (#71).

- Initialize component-led tasks and report progress without implicit execution quotas (#65).

### Fixed

- Keep worker checklists as progress evidence instead of requiring host delivery before engineering handoff; recover completed diagnostic checkpoints without replaying uncertain execution (#269).

- Give promotion directors retrievable target-check evidence and a distinct live-promotion goal while preserving source acceptance and provenance (#265).

- Page complete steward review evidence instead of embedding large patches in model input (#262).

- Measure the production shared catalog in context-size acceptance while preserving its existing safeguard and authority checks (#260).

- Admit same-package simulated tasks against the active host's captured identity without recapturing advanced upstream staging (#259).

- Preserve the primary execution-store error when SQLite rollback also fails after storage exhaustion (#258).

- Reject new live promotions before task creation when the execution host lacks its GitHub credential (#256).

- Preserve validated diagnostic checkpoints after completed worker failure responses while still refusing uncertain operations (#254).

- Admit diagnosed workday assignment successors through the same ownership, acceptance and checkpoint checks used for tasks (#253).

- Remove the workspace steward’s obsolete prohibition on its component-owned definition; retained runs keep their captured authority (#252).

- Identify frozen acceptance failures in steward corrective and review feedback (#251).

- Reject infeasible behavioral scopes early and return observed specification and characterization deficiencies for correction (#235).

- Page complete director catalogs, retained checkpoint state and assessment input through immutable evidence tools, preventing large histories from overflowing initial prompts without restricting eligible owners (#230).

- Return invalid dependency scope to the requester before creating recipient work; reject behavioral assignment scopes disconnected from the captured test-profile root before workspace preparation, preserving explicit scope and nonbehavioral workflows (#229).

- Preserve original delivery attribution when a workday inherits a verified task candidate, without duplicating publication or stopping unrelated work (#227).

- Give explicit simulated publication retries fresh check observations while retaining failed receipts, deduplicating pending requests and refusing uncertain-operation replay (#228).

- Validate proposed new test registrations, owner and source layout before checked edits, returning corrective feedback without partial writes (#226).

- Reject captured test-selection changes before checked source mutation, allowing stewards to correct proposals without terminating otherwise valid work (#225).

- Resolve confined command and service executables against their actual PATH before dispatch, preserving absolute runtime identity and executable aliases in containers (#223).

- Package a compatible pinned Bubblewrap for real Codex startup while retaining private-client and source confinement (#222).

- Distinguish frozen-regression preservation from the earlier Git diff during review, and inherit mandatory source quality once for every ArcNexus steward (#221).

- Return observed compiler-prerequisite failures as corrective agent feedback without running dependent checks or weakening mandatory verification (#210).

- Preserve confined subprocess input and exit status with deny-all proxy enforcement, remove stale compiled tests, and deduplicate director context without narrowing eligible owners (#148).

- Close retiring-host mutation admission and preserve nonterminal tasks before releasing execution ownership (#199).

- Correct component access guidance through real stewardship, distinguishing current checked edits from historical writable-directory probes (#189).

- Reject malformed ordinary component test fixtures before missing-behavior assertions (#184).

- Preserve specification continuation after an invalid regression operation selection without granting agent-only verification authority (#181).

- Let stewards correct rejected checklist tool claims without aborting valid engineering; retain loop diagnosis and fatal execution safeguards (#178).

- Isolate steward client tools and authentication from personal MCP, app and plugin configuration; validate effective capabilities before inference (#174).

- Preserve installed runtime layouts and surface launcher errors in native qualification fixtures (#176).

- Include previously omitted runtime enforcement suites in native CI qualification (#170).

- Run consolidated architecture and guidance validation during steward verification (#165).

- Keep read-only portfolio discovery stable during concurrent database initialization (#162).
- Refuse cleanup of clean workspaces retained by general tasks, workdays or assignments before any removal effects (#158).

- Stop shared native-test supervisors before removing fixture evidence, preserving diagnostics if shutdown fails (#156).

- Follow the transferred ArcNexus upstream at `fractalsynapse/arcnexus` in active configuration and repository links (#148).

- Preserve captured dependency states and verified delivery context when engineering resumes under the shared scheduler (#147).

- Derive root-owned inventories from actual tracked files and validate generated outputs in each operation’s repository (#145, #146).

- Keep implicit definition ownership anchored to its catalog repository and validate every bound minimal repository (#143).

- Reject legacy environment recipes before starting a new minimal task or workday host (#142).

- Reject obsolete execution budgets before applying a configuration migration (#141).

- Preserve future owned paths in minimal read-only activations, valid pending operations after rejected selections, and declared repository identity in campaign clones (#138, #139, #140).

- Keep one canonical project host when temporary-storage or evidence-root settings change (#137).

### Changed

- Make simplification and three consecutive real self-development cycles the MVP baseline; defer scope expansion and permit ordinary recovery without frozen supervisors (#266).

- Use owner-scoped engineering checks and retain full repository verification on assembled deliveries (#234).

- Move scripted prompt-campaign execution into acceptance-test support and retire `experiment run`; real-agent simulation continues through tasks and workdays (#148).

- Batch related implementation and test authoring before long qualification cycles; preserve final release gates and real director-selected self-development (#148).

- Keep new execution state inside the configured project volume while retaining explicit access to historical state (#193).

- Align the charter with the accepted managed lifecycle, real-agent simulation and pre-phase-three API/UI prerequisites (#148).

- Clarify confined and native qualification with a real steward-produced, independently verified documentation change (#164).

- Use one durable assignment dispatcher and source-read-only model path; reject historical execution budgets and initialize through shared confined operations (#109).

- Route command, HTTP and service execution through shared operations, rejecting legacy executable definitions while retaining historical evidence readers (#109).

- Require minimal version-five authority for new task/workday hosts, workspace preparation and shared-operation test execution; preserve historical inspection and explicit migration (#109).

- Retire component, fixed-owner workday and proposal execution commands; preserve historical inspection and route prompt campaigns through the shared host (#106).

- Enforce readable class/method structure and separate delivery verification lifecycles (#73).
- Align component directories and CLI adapters with ownership and shared test selection (#72).

- Compile class-based TypeScript tests and enforce compact owner-scoped code quality (#64).

- Read YAML configuration and group implementation by accountable owner (#63).

### Added

- Qualify two-owner workdays with declarative experiments and real guidance self-management (#60).

### Added

- Coordinate two stewards through verified workday handoffs (#57).

### Added

- Inspect durable two-owner workdays and checkpoint steward execution (#56).

### Added

- Run declarative simulated and live experiments through the supervised runtime (#53).

### Added

- Own agent guidance and validate tracked instructions through the TypeScript CLI (#51).

### Fixed

- Reconcile interrupted cleanup, validate operation compatibility and expose coordination evidence (#50).

### Added

- Capture selected prior evidence and qualify planned steward operations (#48).

- Probe steward capabilities and supervise local HTTP service leases (#45).

- Expose captured engineering operations with bounded host feedback (#42).

- Capture steward assignment plans, checklists and a live execution timeline (#41).

### Added

- Summarize captured workflow activities and outcomes in Markdown reports (#32).

- Run repeatable single-steward qualification campaigns with retained acceptance evidence (#32).

- Prepare composed workspaces with pinned read-only repository members (#32).

- Host-check the single-steward engineering workflow (#31).

- Validate architecture definitions and inspect resolved assignments (#30).

- Add opt-in bounded corrective attempts on the same steward thread (#25).

- Require explicit component read and write directory policies (#24).

- Capture steward execution contracts and enable research with explicit verification handoff (#23).

- Preserve the development journey and phase-one lessons (#18).

- Show sorted changed files in execution reports through self-development (#13).

- Add repeatable live coding acceptance and self-development definitions (#11).

- Execute one component steward through the Codex SDK (#9).

- Add application-managed workspaces and environment preparation (#7).

- Add initial repository validation CI (#3).

### Fixed

- Supply executable and revision context to bounded stewards (#38).

- Record qualification evidence and correct failure diagnostics and ownership (#32).

- Inspect staged and unstaged candidate changes independently (#22).

- Preserve execution evidence during workspace cleanup (#16).

### Changed

- Default steward execution to Luna (#20).

- Resolve guidance edge cases for self-development (#5).

- Align ArcNexus guidance with iterative self-development (#1).
