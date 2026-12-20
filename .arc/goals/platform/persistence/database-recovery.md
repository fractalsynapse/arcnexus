---
id: database-recovery
priority: 250
---

# Preserve one authoritative journal through deployment and restore

Prepare schemas through serialized, versioned migrations before dependent services accept work. Repeated setup recognizes applied versions; incompatible schemas and migration failures block dependent execution. Runtime credentials lack schema-changing privileges.

Preserve one authoritative journal across processes and containers. Standalone SQLite retains one sequential active task and project writer. Under the approved hosted admission model, independent executions retain one fenced writer per execution, with shared staging publication protected by its authoritative repository-scoped fence. Children within each run remain sequential. Writer disconnection does not prove prior host effects stopped. Reconcile retained work and observe safe ownership before readmission. Cutover preserves event identities, approvals, checkpoints and unfinished positions.

Back up quiesced database and Host state under a common snapshot identity. Restore into an empty database and verify archive digest, migration series, retained command and referenced artifacts before restart. Keep credentials outside archives.

## Success measures

- Clean and repeated setup succeed; migration failure blocks dependent services.
- Standalone competing commands admit one project writer. Hosted competing claims for the same execution admit one fenced writer, while independently admitted executions retain isolated state and effects.
- Lost writer connectivity cannot produce overlapping effects for the same execution. Recovery reconciles uncertain effects before readmission and preserves sibling execution state.
- Shared staging publication remains protected by its authoritative fence across independent executions.
- Matched restore resumes the same commands, questions, checkpoints and evidence under their original execution identities.
