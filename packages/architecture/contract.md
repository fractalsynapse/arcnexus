# Architecture model plugin contract

Stage: **locked**. See the [registry](../../docs/interface/registry.yaml) for authority and history.

## Obligations

Resolve and validate the project, owners, profiles, capabilities, standards, role
bindings, host bindings, delivery policy and contract registry. Expose one resolved
model and one model-facing context builder to all callers. Each activation names
the approved model version it uses. Keep complete
definitions in the capture. The request includes the acting component's relevant
fields, the selected activity's resolved instructions and capabilities, and a
compact catalog index of identities, short summaries and source references rather
than every full component purpose. Include the acting purpose and selected activity
in full, with source provenance. Model settings belong in invocation options. Name withheld
inputs, reference applicable contracts by identity and path, and return requested
definitions whole from the capture. Activity standards are shared references and
filtered to the activity. A general Architect activation receives the repository
revision and the captured instructions and capability catalog for discovery.
Historical receipts, artifacts and proposal lists are retrieved through authorized
Data relations on demand. Explicit human feedback may focus an update. The reviewer receives the complete evidence bundle under
the verification contract.

Codex discovers project directives and skills from its activation environment.
The request builder leaves their discovery and selection to Codex. The host
ensures the harness sees approved project guidance for the captured revision.

A component may inherit a missing non-activity property from the project where
that property permits inheritance. Authority and owned roots stay explicit. Every
component authors its own activity map. Each activity declares role, profile,
instructions, capabilities and standards. Store activity instructions as one
Markdown string, preserving the authored line breaks and formatting. An empty
instruction string or capability or standard list explicitly contributes nothing.
A host activity declares the host as executor and carries no model profile.
An absent activity is unavailable. A partial mapping or unresolved reference is a
validation finding. Neither activities nor their fields inherit project defaults.
Each component chooses its own activity IDs and explicitly declares
`activityFlow.sequence` and `activityFlow.requested` as references to its own
definitions. Optional `activityFlow.sequences` maps contribution names to a purpose and a complete ordered sequence of declared activities. Named sequences may share activities with each other and the default, but cannot repeat an activity internally or include requested or Reflection activities. Sequence order is binding for a new engineering assignment. An
empty default sequence makes the component unavailable for engineering assignments.
Requested activities serve separate authorized inbox work. Each declares a
purpose describing the decision it can inform and the evidence it returns.
Resolve available requested activities and their invocation from the requester
scope and captured capability bindings. Reject unknown IDs, repeated entries,
membership in both lists and unavailable bindings. Activities outside both
lists require an explicit project actor binding or the component’s declared
Reflection binding. Each activated component declares a Reflection activity with an
explicit role, profile and capability set. Its role instructions and the applicable
standards define how to turn observed execution friction into proposals for
component guidance and shared standards. After a component contribution reaches a
recorded conclusion, the Host runs its Reflection as the final activity. For a
special actor such as Planner, Architect, Director or Reviewer, the same rule
applies after that actor finishes its own work. Reflection receives the canonical
recorded evidence scope for the completed contribution, including its failures and
recoveries. It returns evidence-linked proposals or a reason why none is supported.
Reflection cannot change files, current instructions, assignments, verdicts or
approvals. The Host records proposals in the project database for later Architect
assessment. Ordinary waits preserve position and do not start Reflection. An
interrupted pending Reflection remains recoverable on the same contribution.
Form and host validation share
the same model. Keep older captured definitions readable by revision; new live
definitions and edits require string-valued instructions.
The project selects the Director and a nonempty council of independent review
activities by explicit component and activity. Resolve each member through its
own read-only authority. Reject duplicate, missing or Director-overlapping
bindings. Members may require completed check results before assessment.
Architecture updates select the project's explicit architect component and activity;
a missing binding makes that capability unavailable without affecting inspection.
A role supplies standing instructions and owns no files or commands.
Each activity declares its shell command prefixes and shared command groups,
Data relations, approved environment and exact verification commands with
their applicability. Resolve the same grants for inspection, discovery and
activation. Empty grants confer no execution rights. Resolve trusted owner
and workspace values as data. Caller input cannot replace host identity or
expand executable, ownership, service or network authority. The execution
provider independently controls built-in web access.

Architect alone publishes reusable project activity commands under `.arc/architecture/scripts`.
Include strict TypeScript source, command exposure, environment, dependent
activity grants and instructions in the exact review. Validate proposed
scripts in isolation under existing authority. They cannot verify their own
adoption. Capture approved script and runtime identities. Platform executables
retain their component owners. Temporary scripts cannot publish capabilities.
Route requests for reusable commands through Reflection and Architect.

Validate references against captured environment and parser declarations
offline. Name the failing field and activity. Confirm actual runtime support
before adoption and activation. Retain old captures as evidence only.

Validate deterministically and offline. Check ownership, public import boundaries,
cycles, profiles, capabilities, guidance metadata and contract digests through the shared validation service. The resolved model records
trusted plugin identities and their composition. Load it at run admission and
reload it after every applied approved architecture update. Merge permitted object
properties recursively; explicitly supplied scalars and arrays replace defaults,
including empty arrays. Activities do not inherit implicitly, and ownership and
authority stay explicit. Record provenance and reject unresolved references. Proposal records go through the
coordination writer and remain separate from accepted authority. Model checked-edit
tools refuse locked files and the registry. An explicit architect delegation may
name an editor or the trusted host to apply an exact reviewed proposal on the
issue-linked task branch. The host-only application capability checks the proposal,
human approval, original content digests and intended resulting bytes together.
It is never exposed as an agent tool, and a candidate-side approval or registry
change cannot authorize it.

The Architecture Agent assesses approved objectives and goals, the current model
and implementation, and relevant journal observations and Reviewer lessons. It
returns a justified no-change assessment or an initial exact architecture batch
with its purpose, consequences and any indispensable missing capability.
Architect sets standards, ownership and architectural dependencies. It never
authors engineering assignments or their sequence. Research is optional.
Unknown or absent approval leaves the current batch pending. Changes to approved
bytes or architectural intent require renewed approval for the affected batch.
Implementation repair within approved intent retains the applicable approvals.
A revision request retains the preceding proposal and feedback and returns the
same Architect execution to assessment. A successor proposal has its own exact
identity and review. Approve or decline applies to the complete batch, including
changes with cross-file dependencies and derived registry edits. A valid decline
leaves source unchanged.

An ordinary Architect assessment may propose additions, changes or removals to
components, roles, capabilities and standards, create or edit execution profiles,
and change activity bindings in the same reviewed batch. The profile's model
selection identifies a supported harness and model pair. The trusted execution
composition supplies the supported pairs, per-pair reasoning choices and web
search capabilities. Use that same definition for inspection, form options,
candidate validation and activation. Profile validation refuses an unknown pair,
an incompatible reasoning or web search setting, or an incompatible activity
capability binding. Report the profile and field or affected activity. The host
validates provider availability before adoption. Feature development adds support
for new harness and model pairs, including any required harness implementation or
sandbox bindings, through its own approval and verification path. A project profile
selects supported capabilities within the trusted provider's policy.

An explicit architecture file draft at a permitted path and captured revision
uses the same exact proposal preparation and host application. Preparing or
saving that draft grants no authority. The human decision approves its exact
batch once before the host applies it.

Only when a missing capability prevents the next architecture revision may
Architect request Task Run for that capability. Workflow delivers
that work and the approved architecture together through its normal Director,
steward, independent verification and staging boundaries inside the Architect
phase. Validation refuses activation of an unavailable capability or adapter.
After exact approved host application and validation of the required implementation,
Workflow can adopt the resolved model at an activity boundary within the same run,
including while finishing Architect prerequisites. An in-flight activation finishes
or is cancelled first. Revalidate pending work, original acceptance, ownership,
capabilities and affected evidence together before the next activation. Record the
approval, previous and new model identities and any validated runtime adoption;
never infer permission from candidate edits. Historical activations retain their
original model identity. Unavailable adapters prevent adoption. The combined
candidate still requires independent verification and staging delivery. Run begins
with the model of that accepted delivery. A changed proposal baseline requires
reconciliation and a newly reviewable proposal rather than silently rebasing
protected edits.

## Steward-owned contract changes

Keep contracts with their owning components. For each approval stage, resolve
the sole owner through Team using the active accepted model and verify that a
registered contract names that owner. Validate original bytes against the latest
retained workspace checkpoint used to draft the stage. This applies to proposed
and locked contracts. Missing or ambiguous ownership and registry disagreement
block the affected stage. A draft cannot change the authority for its own gate.

The initial approval covers Architect's exact owned changes and the required
outcome of any missing-capability prerequisite. Direction alone creates and
sequences the prerequisite assignments after the approved checkpoint. Other
engineering and foreign contract work belongs to a separate Task Run. Each steward authors or explicitly confirms the exact
draft for its own contracts and eligible protected changes it owns. Present
that steward's protected batch for separate human approval during its
assignment. Implementation-only assignments follow ordinary activities and
checks. Derive the registry delta for each stage from that stage's exact draft.

Bind each steward contribution to its actual scoped activation, parent
execution, assignment, resolved owner, active model, workspace checkpoint,
repository path, and original and proposed content digests. Represent creation
and deletion explicitly. Require matching owner evidence before presenting the
batch. Bind each human approval to its stage's exact identity and checkpoint.
Trusted Host application validates both records, current original bytes and
intended resulting bytes before applying any protected change. Registry edits,
another owner's approval and unapproved candidate state confer no authority.

Changed draft bytes or a changed checkpoint invalidate the affected evidence.
Retain earlier applied approvals and checkpoints. Downstream drafts use the
committed workspace. Changed capabilities, ownership and instructions become
execution authority through the validated adoption boundary. Committed files
remain readable while their adoption is pending.

The project declares exact commands in `checks.acceptance`, `checks.staging`
and `checks.production`. Apply the activity command validator to each list
and reject unknown, duplicate or unsupported bindings.
An optional nonempty `checks.guide` list uses that same validator. It supplies
the captured acceptance and native staging checks only for a Planner delivery
confined to objective and goal records or an approved Architect guide-only
delivery confined to its exact approved paths. Determine eligibility from the
admitted command and actual candidate changes against the reviewed base.
Use the existing acceptance and staging lists for all other work, including
missing-capability development, or when no guide policy was captured. Retain
activity verification, independent review, external CI and production policy.
Source checks use the existing confined Host check runner on the exact
landed revision and the independently captured policy. Published artifact
and deployment evidence use trusted Release provider bindings and the
captured declared checks. A candidate cannot amend its own delivery policy,
select provider credentials or grant itself network or release authority.

## Component dependencies

Declare available capabilities in `dependencies.provides`. Use `delivers`
for capabilities requiring an engineering contribution. A requirement names
one capability and may restrict applicability to named sequences in `when`,
including `default`. Build and validation lists name affected components.
Services reference captured environment services. Exclusive resource names
express shared mutation hazards. None of these declarations grant write access.
Reject ambiguous providers, missing references and invalid sequence conditions
before adoption. Include the resolved declarations in Director discovery.

## Acceptance scenarios

| ID | Observation |
| --- | --- |
| ARC-1 | `load` on the current tree resolves the catalog with one version per family and reports zero findings. |
| ARC-2 | A component file at a foreign version produces a finding naming the file and version; no reader attempts to interpret it. |
| ARC-3 | Validation of a maintained path with zero or two owners fails and names the path. |
| ARC-4 | Two components declaring overlapping roots are refused with both ids named. |
| ARC-5 | A private-module import across owners fails `importsAllowed`; the same import through a declared public module passes. |
| ARC-6 | An import cycle among maintained modules is reported with the cycle path. |
| ARC-7 | Two `capture` calls on the same revision produce identical digests; a catalog edit between them does not change the first snapshot. |
| ARC-8 | An unapproved candidate edit cannot change the resolved authority. After exact approved host application and validated adoption, the same run uses the new model for its next activity and retains the previous model for historical observations. |
| ARC-9 | The request includes the acting owner's relevant fields, selected activity, and a compact catalog index. It names withheld inputs, references contracts, and leaves other activity definitions and Codex-discovered guidance out of the prompt. |
| ARC-10 | Requesting a full definition returns it complete; standards are selected for the activity and returned completely, without application-imposed size caps or truncation. |
| ARC-11 | Validation flags a changed locked digest, missing accepted file or missing record of architectural authority. |
| ARC-12 | A product checked edit of a locked file or its registry is refused. A candidate-side registry modification cannot unlock an existing capture. |
| ARC-13 | Inspection, discovery and activation agree on parsers, resolved command groups, relations, environment and verification for the captured activity. A later turn loses grants absent from its new activity. |
| ARC-14 | A missing binding key fails naming the key; setting `PATH` does not satisfy it. |
| ARC-15 | Proposing an architecture change records the exact proposal and leaves source byte-identical. Only a recorded human delegation to apply that exact proposal can enable the trusted host application path; model checked edits remain refused. |
| ARC-16 | Validation on an unchanged tree produces byte-identical finding output. |
| ARC-17 | The resolved model identifies each composed plugin. A candidate cannot replace trusted composition. A recorded approved model transition and validated runtime adoption can update subsequent activations without changing an in-flight invocation or historical evidence. |
| ARC-18 | Empty capability and standard lists remain empty. Activity instructions round-trip as one Markdown string in Form, Raw, inspection and activation. Live definitions with instruction arrays, missing required fields or unknown references are refused. Older captured bytes remain readable. |
| ARC-19 | Each council member resolves a distinct independent activity with its own read-only grants, role and profile. No binding can double as the Director. |
| ARC-20 | The Architecture Agent uses its explicitly mapped activity, can request optional research, and returns a source-linked no-change assessment or one purpose, consequences and exact diff batch. |
| ARC-21 | Host application refuses missing, declined, forged or stale approval, changed expected content, and bytes outside the approved batch. The journal retains the approval and original failed observations. |
| ARC-22 | Workflow delivers a required missing capability and approved architecture together through independent verification and staging. Once exact approved application and implementation validation permit adoption, its next prerequisite activity can use the new model in the same run. Unavailable adapters block adoption; Run uses the accepted delivery. |
| ARC-23 | The same resolver applies permitted defaults and overrides deterministically, preserves explicit empty arrays and provenance, and refuses an implicit activity or ambiguous ownership. |
| ARC-24 | Activities share a command group without duplicating definitions. Missing, cyclic or incompatible references fail with the field name. Trusted contextual values cannot introduce shell syntax or be overridden by the caller. |
| ARC-25 | Resolve exact commands and applicable inputs at capture. A component sequence with a verification declaration must end in its designated self-review for every selected contribution. Only the Host runs its formal checklist after that review succeeds. The checklist grants no agent authority. Reject competing inter-activity checks, unavailable commands, scripts, parsers and environments. Changing requirements needs approved adoption. |
| ARC-26 | One exact batch can create a profile using a supported harness and model pair and bind activities to it, or edit an existing profile and dependent activities. The form and host agree on reasoning choices. An unsupported pair, incompatible reasoning or web search setting, incompatible capability binding or unavailable provider prevents adoption. Historical activations retain their captured profile. |
| ARC-27 | Requesting a revision retains the original proposal and feedback. The same execution presents a successor. The earlier approval identity grants no authority to the successor, and a stale file draft cannot be applied. |
| ARC-28 | The initial Architect gate covers its exact guide changes and any missing-capability outcome, never assignments. Each steward receives a separate exact protected-batch gate during its assignment. Foreign or forged owner evidence, registry disagreement, an unowned path or a collision blocks the affected gate. |
| ARC-29 | Host application validates the owning steward evidence, that batch’s human approval and its preimages against the current checkpoint. A different owner’s approval or stale draft grants no write. Matching records permit only the exact approved files and derived registry delta for that stage. |
| ARC-30 | Guide, acceptance, staging and production commands resolve offline through a common validator. An invalid reference names its catalog field, and a candidate-side edit cannot change the policy used for its own verification. |
| ARC-31 | Reject malformed dependency profiles and unresolved capabilities. The catalog and Architect File agree on ordered assignment, requested activity membership, and the terminal Reflection binding. Unknown IDs, duplicate membership within a sequence, conflicting activity categories and missing bindings are rejected. Components declare different activity IDs, orders and requested activities using the same schema. |
