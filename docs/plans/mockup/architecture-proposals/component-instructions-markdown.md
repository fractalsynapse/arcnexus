# Store component activity instructions as Markdown

**Proposed for exact approval.** The locked Architecture model uses lists for
activity inputs, and the current Host requires an instruction list. Architect File
can present one Markdown editor while preserving that storage format. This proposal
changes the authored shape for component activity instructions after approval.

## Exact contract amendment

Apply this diff to the locked [Architecture contract](../../../../packages/architecture/contract.md)
at digest `6d7ea51eb0c34cd5cad3cc831da17b1c8f939834147e92783323c0ad58ed1443`.
Record the architect’s approval and the previous and new digests in the registry.

The proposed replacement digest is `2fd5e02fa7dab3fd86cae6111a1ee0d67f09d115677cfc7b585ec9538df34cda`.

```diff
--- a/packages/architecture/contract.md
+++ b/packages/architecture/contract.md
@@ -26,6 +26,9 @@
 that property permits inheritance. Authority and owned roots stay explicit. Every
 component authors its own activity map. Each activity declares role, profile,
-instructions, operations and standards. An empty list explicitly contributes
-nothing. A host activity declares the host as executor and carries no model profile.
+instructions, operations and standards. Author activity instructions as one
+Markdown string. Readers also accept recorded lists of instruction strings and
+use every entry in order. An empty instruction value and an empty operation or
+standard list explicitly contribute nothing. A host activity declares the host
+as executor and carries no model profile.
 An absent activity is unavailable. A partial mapping or unresolved reference is a
 validation finding. Neither activities nor their fields inherit project defaults.
@@ -132,5 +135,5 @@
 | ARC-16 | Validation on an unchanged tree produces byte-identical finding output. |
 | ARC-17 | The resolved model identifies each composed plugin. A candidate cannot replace trusted composition. A recorded approved model transition and validated runtime adoption can update subsequent activations without changing an in-flight invocation or historical evidence. |
-| ARC-18 | An explicitly empty list stays empty. A missing activity remains unavailable. Omitting a required field or referencing an unknown role, profile, operation or standard produces a finding. |
+| ARC-18 | An explicitly empty activity instruction string or list contributes nothing. A Markdown string and a legacy list expressing the same instructions produce the same complete, ordered model context. A missing activity remains unavailable. Omitting a required field or referencing an unknown role, profile, operation or standard produces a finding. |
 | ARC-19 | The director and independent verifier resolve their role and profile from their own explicitly selected component activity. |
 | ARC-20 | The Architecture Agent uses its explicitly mapped activity, can request optional research, and returns a source-linked no-change assessment or one purpose, consequences and exact diff batch. |
```

## Migration acceptance

Accept both forms in validation and normalize them at the Architecture boundary
before building the Agent context. Keep the exact captured YAML readable by revision.
Use a Markdown scalar when an operator edits instructions on an eligible revision.
Leave existing files alone until edited or deliberately migrated. Verify equivalent
model-facing context, exact approved bytes and zero changes to operation grants.
