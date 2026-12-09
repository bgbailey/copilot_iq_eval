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

## 4. Live tenant verification and manual `v1.0.0` release handoff

Offline CI green proves code, schemas, evaluators, and fixture replays only; customer-release green requires manual verification by each named role below. Stop if authorization, budget, identity, or critical evidence is missing, or if any confirmed permission leak remains.

| Owner role | Required manual verification | Exit evidence (sanitized only — never commit raw logs, tokens, real emails, or tenant/workspace/agent IDs) |
|---|---|---|
| **Tenant Admin** | Grant [WorkIQ Client App consent](https://github.com/microsoft/work-iq/blob/main/ADMIN-INSTRUCTIONS.md) in the demo tenant and confirm tenant web-grounding posture. | Consent confirmed; web-grounding posture (`disabled_verified` or `enabled_verified`) recorded. |
| **Authorized Operator** | Approve prompt budget (**180 prompts** for full run: `15 questions × 2 users × 2 targets × 3 repeats`, budgeting the 1-prompt Q12 smoke and targeted reruns separately); confirm both non-admin Viewer identities (`tester.full`, `tester.emea`), RLS views, and deployed agent ID privately; run the Q12 smoke, then the full bundle via `notebooks/run_eval.ipynb` and publish explicitly to `eval_lh`. | Scrubbed per-target/role attestation (role alias, `capture_mode = "live_a2a"`, build/judge settings, matrix coverage, gate reason, observed `V1`/`V4` limits) committed to `docs/tested-with.md`. |
| **Independent Reviewer** *(solution engineer, no author help)* | Follow both clean-checkout paths (`python scripts/show_q12.py` and `quickstart/1-setup.md`..`3-review-and-improve.md`), capture one real failed question, make **one** change, rerun the **same** question/user/target with the same data and graders, and record the outcome (even if still red). | Written clean-checkout review note and single-change before/after rerun outcome. |
| **Maintainer** | Verify upstream `microsoft/skills-for-fabric` tested commit/date in `docs/tested-with.md`, review sanitized attestations, record the release decision, and (only when explicitly approved and separately authorized) tag `v1.0.0` manually. Keep any org open-source transfer and its approvals separate; never store release credentials in automation. | Reviewed release decision in `docs/tested-with.md` and manual git tag `v1.0.0`. |

- [ ] **Tenant Admin:** Complete WorkIQ Client App admin consent and confirm tenant web-grounding status.
- [ ] **Authorized Operator:** Approve the 180-prompt full budget (+ separate smoke/rerun budget), verify Q12 smoke routes/identities privately, execute one complete live run across both targets, both roles, and 3 repeats, and commit only scrubbed attestations updating `V1` and `V4` in `docs/tested-with.md`.
- [ ] **Independent Reviewer:** Complete both clean-checkout paths without author help and verify one single-change before/after rerun on the same failed question, user, and target.
- [ ] **Maintainer:** Confirm `microsoft/skills-for-fabric` tested version/commit/date, record the release decision, and manually tag `v1.0.0` (with zero release credentials in CI).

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
