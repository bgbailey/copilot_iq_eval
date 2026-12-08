# Release checklist (Phase 3 — public Microsoft open-source release)

Use this checklist when moving `copilot_iq_eval` from a personal repository to a shared Microsoft open-source home and cutting the public `v1.0.0` release.

## 1. Microsoft open-source release and org transfer

- [ ] Open the Microsoft open-source release request for the target organization (for example `Azure-Samples` or `microsoft`).
- [ ] Agree on an executive sponsor / team owner and confirm the support statement ("community accelerator, provided as-is; not a Microsoft product").
- [ ] Audit Git commit history for personal emails, secrets, tenant/subscription/workspace GUIDs, or non-Contoso data before transferring the repository.
- [ ] Transfer the repository and verify branch protection on `main` requiring `.github/workflows/validate.yml` to pass before merge.

## 2. Licence, trademark, and security review

- [ ] Confirm `LICENSE` (MIT), `SECURITY.md`, `CODE_OF_CONDUCT.md`, `SUPPORT.md`, and `TRANSPARENCY_FAQ.md` match Microsoft OSS policy.
- [ ] Confirm Microsoft trademark attribution appears in `README.md`.
- [ ] Confirm zero policy answers remain in `agent/basic/` or `agent/advanced/` instructions (canary fact `variance-desk@contoso.com` lives only in the generated SharePoint playbook).
- [ ] Confirm `python scripts/validate_repo.py` passes with zero schema, link, or tenant-hygiene warnings.

## 3. Maintainers and CODEOWNERS

- [ ] Name at least one backup maintainer alongside `@bgbailey` in `.github/CODEOWNERS` before org transfer.
- [ ] Confirm issue templates (`.github/ISSUE_TEMPLATE/`) and PR template (`.github/pull_request_template.md`) point to the transferred repository URLs.

## 4. First live capture and `v1.0.0` tag

- [ ] Complete tenant-admin approval for the **Admin-approved WorkIQ Client App** per the Evaluations CLI admin instructions.
- [ ] Execute one complete live run across both front doors (`chat` and `agent`), both test users (`full_access` and `emea`), and 3 repeats (`90` prompts per target; `180` total).
- [ ] Scrub and commit the live capture tagged `capture_mode = "live_a2a"` alongside `runevals --version` output and updated `V1`/`V4` status in `docs/tested-with.md`.
- [ ] Tag `v1.0.0` with release notes summarizing the core path, deep dives, and the `docs/tested-with.md` version table.

## 5. Enablement video outlines

### 3-minute core walkthrough

1. **0:00–0:35 — The point of view:** show `docs/architecture/approach.png`; explain why evaluating the real front door as each security role matters.
2. **0:35–1:30 — Run both front doors:** show the same 15 questions running against Copilot Chat and the Declarative Agent as `full_access` and `emea` (`quickstart/2-run.md`).
3. **1:30–2:30 — One Power BI page:** walk through `EvalScorecard`, highlight the EMEA row-level security contrast, the `Sales Sandbox` trap, and the SharePoint canary check.
4. **2:30–3:00 — Fix one lever and rerun:** show one targeted fix flipping failing questions to green without regressions.

### 10-minute deep-dive walkthrough

1. **0:00–2:00 — Core vs. deep-dive split:** 3-table core (`runs`, `answers`, `checks`) vs. 5-table trace layer.
2. **2:00–4:30 — Trace the answer:** sidecar turn timing and `SemanticModelLogs` DAX correlation verifying which model and user identity ran.
3. **4:30–6:30 — Statistics and reviewer sign-off:** `pass^k`, Wilson intervals, paired McNemar comparison, and the 2-tab Rayfin reviewer app.
4. **6:30–8:30 — Component eval and judge calibration:** `fabric-data-agent-sdk` evaluation and calibrating Foundry judges against human ratings.
5. **8:30–10:00 — Production monitoring loop:** turning Purview `CopilotInteraction` audit logs and Agent 365 telemetry into new golden questions.

## 6. Monthly maintenance cadence

- [ ] On the first week of each month, check new releases of `@microsoft/m365-copilot-eval`, Declarative Agent manifests, Fabric IQ connectors, and `microsoft/skills-for-fabric`.
- [ ] Re-run `pwsh -File scripts/preflight.ps1` and `python scripts/validate_repo.py` against updated versions.
- [ ] Update `docs/tested-with.md` (with the new verified date) and record breaking or behavior changes in `CHANGELOG.md`.
