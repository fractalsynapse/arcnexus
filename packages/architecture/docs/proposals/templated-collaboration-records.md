# Templated collaboration records

Status is proposed. The architect must approve exact patch `1fc94500` and
authorize its application before the locked contracts or registry change.
The manifest records the full patch digest and the base and resulting file
identities. The registry text in the patch calls for a separate approval receipt.

- [Exact contract and registry patch](templated-collaboration-records.patch)
- [Baseline and digests](templated-collaboration-records.json)
- [Work item #799](https://github.com/fractalsynapse/arcnexus/issues/799)

## Why this changes

The inspection parity delivery showed that the current issue and PR repeat the
goal, activity commit subjects repeat the checkpoint name, and the final
comment reports a landing without explaining the work. A later steward needs
to recover what was intended, what changed, what was proven, and where to
resume. Those facts already belong to the work record, checked edits, and
journal. The proposal makes the same facts readable in GitHub and ArcNexus
records and available through the existing Agent context and reads.
[Original issue](https://github.com/fractalsynapse/arcnexus/issues/797) ·
[Original review](https://github.com/fractalsynapse/arcnexus/pull/798)

## Record lifecycle

| Record              | Required information                                                                                                                                  | Source                                                                                                                                                       |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Issue               | Specific subject, problem, original instruction, intended outcome, scope, owners, acceptance, planned checks, and current state                       | Direction records intent and accepted assignments. The Host records the baseline and links later changes to it.                                              |
| Progress comment    | Intent, confirmed commit descriptions, what changed or why the plan moved, applicable evidence, unresolved decisions, and the next accountable action | Workflow supplies a durable contribution, decision, handoff, repair, or hold. The Host resolves exact commit links and results.                              |
| Commit              | Specific subject, reasons, observed changes, scope, and work reference                                                                                | Stewards and reviewers propose wording using their current activity. The Host validates it against the checked changes and retains the actual final message. |
| PR or review record | Original intent and linked issue, changes by owner, criterion coverage, accepted verdict, check status, known risks, and deferred work                | Delivery uses the exact candidate and its trusted evidence. Pending checks remain explicit. Post-landing results belong in the linked delivery update.       |

Use ArcNexus's [issue template](../../../../.github/ISSUE_TEMPLATE/work-item.md)
and [PR template](../../../../.github/pull_request_template.md) as the authoring
surfaces for humans and the renderer's canonical inputs. Add comment and commit
templates during implementation. Trusted project bindings can select their own
templates or the bundled set. Capture the selected bytes at admission so a
template change during a run cannot alter a retained write. Normalize provider
links and transport constraints at the Collaboration boundary.

## Worked example

For the parity goal, a clear issue title would be **Verify Agent inspection parity
through App Server**. The body would carry the goal and acceptance criteria,
including matching request and tool descriptions, empty tool scope, and
independent web search policy. The tests and review start out as pending.

A checkpoint could use the following subject and body:

```text
test(execution): cover inspection parity through App Server (#797)

Run the shared inspection scenarios through the configured App Server adapter.
Cover actor and activity scope, including activities with no project tools and
an independently controlled web search setting.
```

The progress comment after the first self-review would explain that the earlier
tests used the subprocess boundary, record the evidence, and identify Execution
Testing as the next action. The comment after the repaired checkpoint would
link the actual commit and resulting checks. If the Host stopped mid-activity,
a resumed steward would see the last confirmed checkpoint, the unresolved
finding, and the work still owed. The completed PR would explain the coverage
change and report the independent verdict. The delivery update would link the
actual staging commit and its post-landing checks.

## Implementation gate

Start with public regressions using early issue creation, a steward repair,
an interrupted checkpoint, resume under a changed template, and a lost
provider acknowledgment. Exercise GitHub and ArcNexus-managed records with
the same normalized facts. Verify that a provider write failure retains the
same issue, review, commit, and cursor. Demonstrate that a resumed agent can
recover from retained facts and that imported contributor text survives
templated updates.

Complete independent review, staging checks, and a focused end-to-end delivery
exercise with these templates active before resuming ordinary goal runs. The
exercise must verify the actual rendered issue, progress comment, checkpoint
and staging commits, final review record, and retained resume context.
