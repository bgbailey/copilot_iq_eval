## Work item

Closes #

## What changed

-

## How it was verified

- [ ] `python scripts/validate_repo.py`
- [ ] `npm --prefix deep-dives/reviewer-app run build` (if `deep-dives/reviewer-app/` changed)
- [ ] `pwsh -File scripts/preflight.ps1` (if setup or CLI commands changed)
- [ ] Documentation, `docs/tested-with.md` (if versions changed), and `CHANGELOG.md` updated

Summary output from the commands above:

```text

```

## Capture provenance and live status

State whether any updated sample/result files are `capture_mode = "live_a2a"` or `capture_mode = "synthetic_fixture"`, and note any live-tenant behaviors not yet re-verified. Write `None` if not applicable.

## Checklist

- [ ] No tenant IDs, subscription IDs, workspace/item GUIDs, real UPNs, secrets, or real customer answers (`@contoso.com` only)
- [ ] No SharePoint policy answers or canary facts copied into `agent/basic/` or `agent/advanced/` instructions
- [ ] `custom-evaluators/` folder name preserved and datasets validate against `schema/v2/eval-document.schema.json`
- [ ] No Fabric workspace deletion logic added
