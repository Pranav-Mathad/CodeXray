# Reviewed decisions

One file per analysed repository: `rules/<repo_id>.yaml`.

`codexray decisions propose` writes the proposals into the run folder: `proposals.yaml`
in this format, and `proposals.json` with each source's outcome and a dry run of every
checkable proposal against the map (links it applies to, exceptions, examples). A person
reviews them, sets `reviewed: true` on the rules that are right, and commits the result
here. Only reviewed rules can produce a finding. The record is `Decision` in
`src/codexray/core/contracts.py`; the shapes and sources are in spec.md §9.1.

```yaml
- id: <repo_id>/only-via-api
  statement: "Other modules reach a module only through its api, domain or dto folders."
  shape: only_via            # forbid | only_via | direction | acyclic, or null if not checkable
  args: { target: "M:*", door: ["api", "domain", "dto"] }
  source: { kind: enforced, path: "path/to/the/source", lines: [31, 60] }
  scope: { modules_covered: 12 }
  exceptions_allowed: []     # the project's own ignore list, with its source
  proposed_by: ai            # ai | computed | hand
  reviewed: true
```
