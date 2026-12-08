# Bring Your Own Tenant

After completing the 15-minute Core Path on synthetic Contoso (`@contoso.com`), follow this guide to swap in your own semantic models, SharePoint policies, least-privileged `Viewer` test users, and golden questions — and to budget Copilot prompt credits separately from LLM judge token costs.

See [docs/tested-with.md](../../docs/tested-with.md) for tested tool versions.

## Step 1: Prepare Your Semantic Models and Workspaces

Keep your data workspace strictly separate from your evaluation workspace so restricted test users can never read cross-user evaluation results.

- **Model workspace:** Place your certified Power BI semantic models in a dedicated model workspace. Endorse authoritative models as Certified or Promoted, and apply Microsoft Fabric **Prep data for AI** (AI schema selection, business-term synonyms, custom instructions, and verified answers).
- **Optional decoy check:** If users in your tenant frequently confuse an older sandbox or draft semantic model with the certified model, keep one clearly tagged non-production decoy model during pre-release testing to verify your agent avoids it.
- **Reviewer-only evaluation workspace:** Place `eval_lh`, evaluation notebooks, your Power BI scorecard report, and the optional Reviewer App in a separate reviewer-only workspace.
- **Cost control without deletion:** Pause idle Fabric capacities under bounded leases when you finish an evaluation cycle — **never delete Fabric workspaces** or wipe their contents during cleanup.

## Step 2: Prepare Your SharePoint Policies and Knowledge Sources

- **Tight grounding scope:** Point your declarative agent's `OneDriveAndSharePoint` capability to the exact SharePoint library or specific document IDs (`items_by_sharepoint_ids`) that hold authoritative policies, rather than leaving an entire unstructured archive in scope.
- **Record source expectations:** Note the exact document filename slugs you expect Copilot to cite on policy questions (`expected_doc_slug`) and any superseded draft document slugs it must avoid (`forbidden_doc_slugs`).

## Step 3: Provision Least-Privileged `Viewer` Test Accounts

Row-level security (RLS) in Power BI and Microsoft Fabric **never applies** to workspace `Admin`, `Member`, or `Contributor` roles. Evaluating with an admin account gives false confidence that RLS works.

- Create dedicated test accounts matching your real access personas — for example, one unrestricted account (`full_access`) and one or more regionally or departmentally scoped accounts (such as `emea` or `east`).
- Assign each test account **item-level Read** (or workspace `Viewer`) permission on the semantic model and Read permission on only the SharePoint documents that persona is allowed to see.
- Assign test accounts **zero access** to the reviewer-only evaluation workspace (`eval_lh`, notebooks, scorecard, and Reviewer App).
- Authenticate each test account interactively via `runevals --account <test-user-upn>` through the operating system's auth broker. Never inspect, copy, or decrypt local MSAL token cache files.

## Step 4: Author Your Golden Questions

Start small and high-signal (10 to 20 questions) before expanding to 50 or more.

- **Cover five question shapes:** Named-source KPI lookups, unqualified routing questions (no report name given), SharePoint policy lookups, cross-source questions combining a metric with a policy rule, and out-of-scope restraint questions (speculative future numbers or another region's restricted data).
- **Anchor every KPI row in DAX:** Write an exact `truth_dax` query for each `(question, access_level)` row so your dataset builder recalculates expected values directly from your certified semantic model instead of hand-typed stale numbers.
- **Define concrete tolerances and forbidden leaks:** Set tight numeric tolerances (`rel_tol`, `abs_tol`) and list forbidden cross-region values or draft names in `forbidden_terms` and `forbidden_values`.
- **Keep committed files clean:** Never commit real tenant IDs, workspace or item GUIDs, personal UPNs, secrets, `env/.env.dev`, or unredacted customer transcripts into Git. Store real environment identifiers only in gitignored local `.env` files.

## Step 5: Prompt and Cost Budget Calculator

Budget **Microsoft 365 Copilot prompt volume** separately from **LLM judge token cost**, because they bill on different meters and scale differently.

### 1. Live Microsoft 365 Copilot Prompt Volume

Every live evaluated turn sends one prompt to Microsoft 365 Copilot:

```text
copilot_prompts = questions × users × repeats × front_doors
```

- `questions`: Number of golden prompts in your suite.
- `users`: Number of least-privileged test personas (for example, `2` for `full_access` + `emea` or `east`).
- `repeats`: Independent trials per `(user, question)` cluster (`1` for fast smoke checks; `3` for `pass^3` reliability).
- `front_doors`: `1` when testing a single target (`chat` or `agent`), or `2` when comparing out-of-the-box `chat` against your custom declarative `agent` side by side.
- Offline re-scoring with `runevals --evaluate-only <captured-file>` consumes **`0` Copilot prompts**.

### 2. LLM Judge Token Cost (Separate Meter)

- **Code checks only:** **`$0` LLM judge token cost** (`numeric_match`, `forbidden_terms`, `Citations`, and post-run `source_audit` run locally).
- **Code checks + Microsoft Foundry judge (`--judge-backend azure`):**

```text
judge_calls  = copilot_prompts × llm_evaluators_per_item
judge_tokens = judge_calls × (avg_input_tokens + avg_output_tokens)
```

For typical business KPI answers (1,000 to 1,500 input tokens including rubric, context, expected answer, and response, plus 100 to 250 output tokens per judge call), multiply `judge_calls` by your pinned Azure OpenAI / Microsoft Foundry model's per-million-token pricing.

### Worked Budget Examples

| Scenario | Questions | Users | Repeats | Front Doors | Live Copilot Prompts | Code-Only Judge Cost | Judged Mode (`5` LLM graders/item) |
|---|---:|---:|---:|---:|---:|---|---:|
| Fast smoke check (`agent` only) | 5 | 2 | 1 | 1 | **10** | `$0` | ~50 judge calls (~75K tokens) |
| Two-front-door comparison (`chat` vs. `agent`, 1 repeat) | 10 | 2 | 1 | 2 | **40** | `$0` | ~200 judge calls (~300K tokens) |
| Full single-target baseline (`pass^3`, 3 repeats) | 14 | 2 | 3 | 1 | **84** | `$0` | ~420 judge calls (~630K tokens) |
| Full two-front-door `pass^3` study | 14 | 2 | 3 | 2 | **168** | `$0` | ~840 judge calls (~1.26M tokens) |
| Expanded domain suite (`50` questions, 3 repeats, 1 target) | 50 | 2 | 3 | 1 | **300** | `$0` | ~1,500 judge calls (~2.25M tokens) |
| Offline rubric iteration (`runevals --evaluate-only`) | 14 | 2 | 1 | 1 | **`0`** | `$0` | ~140 judge calls (~210K tokens) |

### Practical Cost Guardrails

- Set a monthly Microsoft 365 Copilot credit spending cap in the Microsoft 365 admin center before running multi-repeat cycles.
- Set an Azure budget alert on the subscription hosting your Microsoft Foundry judge deployment.
- Iterate on rubrics and judge prompts using `runevals --evaluate-only` against captured answers before spending Copilot credits on another live run.
