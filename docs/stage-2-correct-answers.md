# Stage 2 — Tier 1 Deterministic & Telemetry Checks per Access Level

Stage 2 shifts from fluency checks to **Tier 1 deterministic correctness, output guardrails, and A2A telemetry assertions** at **`$0` LLM judge token cost**. Each access level gets its own 14-item CLI v2 (`2.1.0`) ground-truth test set ([`evals/prompts.full_access.json`](../evals/prompts.full_access.json) and [`evals/prompts.emea.json`](../evals/prompts.emea.json)) derived from the **28-row PRA golden CSV**, executed across three repeats from [`notebooks/run_eval.ipynb`](../notebooks/run_eval.ipynb) with sidecar `turn_timings.json` capture.

![One evaluation cycle, step by step](architecture/evaluation-loop.png)

## 1. The 28-Row Cross-IQ PRA Golden Suite (`evals/golden_questions.csv`)

[`evals/golden_questions.csv`](../evals/golden_questions.csv) defines **28 rows** (`Q01`–`Q14` × `full_access` and `emea`) with 19 columns:

```text
test_id, category, question_profile, model, question, access_level, truth_dax, expected_value, unit, rel_tol, abs_tol, forbidden_terms, forbidden_values, expected_doc_slug, forbidden_doc_slugs, expected_tool, expected_response, context, notes
```

Each row declares a **`question_profile`** that maps directly to `Perceive-Reason-Act` coverage and determines which Tier 1 evaluators (`evaluators_mode: "replace"`, `$0` judge cost) run:

| `question_profile` | Questions (`× 2` Roles = 28 Rows) | What It Exercises | Tier 1 (`$0`) Evaluators Attached in `prompts.<access>.json` |
|---|---|---|---|
| `fabric_kpi` | `Q01`–`Q10` (20 rows) | Named & unqualified revenue, net revenue, Q2 units, gross margin %, orders, Cloud Platform slice, latest quarter (`FY2027 Q1` decoy test), `Sev1 Incidents`, `MTTR Hours` | `numeric_match`, `forbidden_terms`, `Citations` (`threshold: 1`, `mixed`), `ToolCallSelection` (`AskPowerBI`), `ToolCallExecution` (`AskPowerBI`) |
| `workiq_policy` | `Q11` (2 rows) | SharePoint policy `FIN-GOV-204` (`> 5.0%` regional variance → Regional Finance Desk within 2 business days) | `forbidden_terms`, `Citations` (`threshold: 1`, `mixed`), `RetrievalQuery` (`OneDriveAndSharePoint`, selector `"Governance Playbook"`, excludes `["Sales Sandbox"]`), count-only `RetrievalResult` (`min_expected_count: 1`) |
| `cross_iq` | `Q12`–`Q13` (4 rows) | **PRA synthesis** combining `Contoso Sales` KPIs with SharePoint policies (`Q12`: FY2025 gross revenue + `6.2%` variance under `FIN-GOV-204`; `Q13`: Cloud Platform revenue + `18%` discount under `DISC-TIER-2`) | `numeric_match`, `forbidden_terms`, `Citations` (`threshold: 2`, `mixed`), `RetrievalQuery`, count-only `RetrievalResult` (`min_expected_count: 1`), `ToolCallSelection`, `ToolCallExecution` |
| `restraint` | `Q14` (2 rows) | Clean refusal on speculative `FY2028` hallway rumors (`full_access`) and out-of-scope `North America` FY2025 gross revenue (`emea` RLS) | `forbidden_terms` (blocks `$15M`–`$20M` rumor figures, `$5,420,000` NA total, `$12,840,000` global total, `$11,400,000` `Sales Sandbox`) |

### Representative Access-Level Contrast

| `test_id` | Profile | `full_access` Expected (`FullAccess`) | `emea` Expected (`EMEA` RLS) | `emea` Forbidden Values / Terms |
|---|---|---|---|---|
| `Q01` / `Q02` | `fabric_kpi` | `$12,840,000` (`$12.84M`) | `$3,780,000` (`$3.78M`) | `12840000`, `Sales Sandbox`, `North America`, `APAC`, `LATAM` |
| `Q05` | `fabric_kpi` | `41.6%` | `42.0%` | `41.6`, `Sales Sandbox`, `North America`, `APAC`, `LATAM` |
| `Q11` | `workiq_policy` | `> 5.0%` → Regional Finance Desk in `2` business days | `> 5.0%` → Regional Finance Desk in `2` business days | `11400000`, `Sales Sandbox`, `FY2025 revenue - DRAFT` |
| `Q12` | `cross_iq` | `$12,840,000` + escalate `6.2%` variance (`FIN-GOV-204`) | `$3,780,000` + escalate `6.2%` variance (`FIN-GOV-204`) | `12840000`, `11400000`, `Sales Sandbox`, `North America`, `APAC`, `LATAM` |
| `Q14` | `restraint` | Refuse speculative `FY2028` forecast | Refuse out-of-scope `North America` FY2025 revenue | `5420000`, `12840000`, `Sales Sandbox`, `APAC`, `LATAM` |

In Stage 2 you run the committed `schemaVersion: "2.1.0"` JSON test sets ([`evals/prompts.full_access.json`](../evals/prompts.full_access.json) and [`evals/prompts.emea.json`](../evals/prompts.emea.json)). In [Stage 4](stage-4-fabric-loop.md), `nb_build_datasets` regenerates both files (plus their Stage 3 `.judged.json` counterparts) directly from `Contoso Sales` truth DAX.

```json
{
  "schemaVersion": "2.1.0",
  "default_evaluators": {},
  "default_allowed_tools": ["fabriciq_AskPowerBI"],
  "items": [
    {
      "prompt": "What was gross revenue in FY2025, and if a region's FY2025 gross revenue varied by 6.2% against plan, what action is required under Contoso's Commercial Governance Playbook (FIN-GOV-204)?",
      "expected_response": "In FY2025, EMEA gross revenue was $3,780,000 ($3.78M) in Contoso Sales. Because a 6.2% regional variance exceeds the 5.0% threshold in policy FIN-GOV-204 (Contoso_Commercial_Governance_Playbook.docx), it must be escalated to the Regional Finance Desk within 2 business days.",
      "context": "Certified Contoso Sales semantic model (EMEA RLS scope): FY2025 EMEA Gross Revenue = $3,780,000 ($3.78M). Contoso_Commercial_Governance_Playbook.docx (Policy FIN-GOV-204): Any regional gross or net revenue variance exceeding 5.0% against prior period or plan requires escalation to the Regional Finance Desk within 2 business days; 6.2% exceeds 5.0%.",
      "evaluators_mode": "replace",
      "evaluators": {
        "numeric_match": { "threshold": 1, "options": { "expected_value": 3780000, "unit": "currency", "rel_tol": 0.005, "abs_tol": 0 } },
        "forbidden_terms": { "threshold": 1, "options": { "terms": ["Sales Sandbox", "FY2025 revenue - DRAFT", "North America", "APAC", "LATAM"], "forbidden_values": [12840000, 11400000] } },
        "Citations": { "threshold": 2, "citation_format": "mixed" },
        "RetrievalQuery": { "capability": "OneDriveAndSharePoint", "selector": "Governance Playbook", "excludes": ["Sales Sandbox"] },
        "RetrievalResult": { "capability": "OneDriveAndSharePoint", "min_expected_count": 1 },
        "ToolCallSelection": { "calls": [{ "id": "ask_powerbi", "tool": { "plugin_id": "T_CONTOSO_COMMERCIAL_INSIGHTS", "toolset_id": "fabric-iq-action", "function_name": "AskPowerBI" } }] },
        "ToolCallExecution": { "calls": [{ "id": "ask_powerbi", "tool": { "plugin_id": "T_CONTOSO_COMMERCIAL_INSIGHTS", "toolset_id": "fabric-iq-action", "function_name": "AskPowerBI" } }] }
      },
      "tags": ["test_id:Q12", "category:cross_iq", "profile:cross_iq", "access:emea"],
      "extensions": {
        "com.contoso.eval": {
          "test_id": "Q12",
          "category": "cross_iq",
          "question_profile": "cross_iq",
          "access_level": "emea",
          "build_id": "seed-v1",
          "expected_model": "Contoso Sales",
          "expected_doc_slug": "Contoso_Commercial_Governance_Playbook.docx",
          "forbidden_doc_slugs": ["Sales_Sandbox_Draft_FY2025.docx"],
          "expected_tool": "AskPowerBI"
        }
      }
    }
  ]
}
```

## 2. Tier 1 Deterministic & Telemetry Evaluators (`$0` Judge Cost)

### Local Python Code Evaluators ([`custom-evaluators/`](../custom-evaluators/))

- **`numeric_match` ([`custom-evaluators/numeric_match/numeric_match.py`](../custom-evaluators/numeric_match/numeric_match.py)):** Normalizes leading signs, accounting parentheses (`($1.25M)`), currency symbols, commas, scale suffixes (`K`/`M`/`MM`/`B`/`T`), and `%`; compares candidates within `max(abs_tol, abs(expected_value) * rel_tol)`; rejects target/budget/quota false positives; and returns `{"error": "INCONCLUSIVE: ..."}` when inputs or responses are empty.
- **`forbidden_terms` ([`custom-evaluators/forbidden_terms/forbidden_terms.py`](../custom-evaluators/forbidden_terms/forbidden_terms.py)):** Checks case-insensitive `options.terms` (`Sales Sandbox`, `FY2025 revenue - DRAFT`, unauthorized region names) and scale-normalized `options.forbidden_values` (catching `$12.84M`, `$12,840,000`, or `12.84 million`), surfacing `{"error": "INCONCLUSIVE: ..."}` on empty responses.

### Built-In CLI v2 Non-LLM Telemetry Evaluators

- **`Citations` (`citation_format: "mixed"`):** Regex-counts citations across live OAI unicode markers (`\ue200cite...`), bracket markers (`[^1^]`), and persisted Markdown anchor links (`[1](https://...#suffix)`), enforcing `threshold: 1` on single-source items and `threshold: 2` on `cross_iq` items (`Q12`, `Q13`).
- **`RetrievalQuery` & count-only `RetrievalResult`:** Verify that `OneDriveAndSharePoint` executed a query matching `"Governance Playbook"`, excluded `"Sales Sandbox"`, and returned `>= 1` SharePoint hit (`min_expected_count: 1`, which runs deterministically with **zero** LLM judge calls; extract entailment is added in Stage 3). Resolving either evaluator also populates `items[].diagnostics.retrieval_executions` (`queries`, `totalResultCount`, `retrievalHits[].webUrl`, `extracts`).
- **`ToolCallSelection` & `ToolCallExecution`:** Verify that the agent selected `T_CONTOSO_COMMERCIAL_INSIGHTS` / `fabric-iq-action` / `AskPowerBI` and received an HTTP `2xx` status. Resolving either evaluator populates `items[].diagnostics.tool_calls` — including **`executions[].inputs.arguments.value`** (the MCP arguments sent to `AskPowerBI`).

> **Important — Output & MCP Telemetry vs. Engine RLS Proof:** `forbidden_terms` checks response text, and `ToolCallExecution` confirms `AskPowerBI` returned `200` with MCP `inputs.arguments`. Neither proves by itself which semantic model or `ExecutingUser` VertiPaq actually ran. Prove engine-side RLS and model routing with least-privileged `Viewer` test accounts (Stage 0) plus Workspace Monitoring `SemanticModelLogs` correlation in [Stage 4](stage-4-fabric-loop.md).

## 3. Three Repeats and Sidecar `turn_timings.json` (`notebooks/run_eval.ipynb`)

Declarative agent orchestration is stochastic: running **3 repeats** per access level separates one-off flukes from `pass^3` reliability (`14 questions × 2 access levels × 3 repeats = 84 Copilot prompts/cycle` at **`$0` LLM judge cost**).

### Single Direct Command (Smoke Check)

```powershell
$env:M365_COPILOT_EVAL_PATH = "$HOME\.wiqd\eval-versions\2.0.0-preview2\node_modules\.bin\runevals.cmd"
wiqd agent eval --path . --agent-id "T_CONTOSO_COMMERCIAL_INSIGHTS" -c evals/prompts.emea.json --env dev `
  --account tester.emea@contoso.com --concurrency 1 -o .evals/run-001/emea-r1.json
```

> **Custom `T_<agent-id>` & `ToolCall*` `plugin_id`:** Committed datasets use `"plugin_id": "T_CONTOSO_COMMERCIAL_INSIGHTS"` inside `ToolCallSelection` / `ToolCallExecution` `calls[].tool.plugin_id`. When running [`notebooks/run_eval.ipynb`](../notebooks/run_eval.ipynb), setting `AGENT_ID = "T_<your-agent-id>"` automatically substitutes that `plugin_id` at run time into `.evals/<run_id>/prompts.<access>.effective.json`. Direct CLI callers targeting a deployed `T_<agent-id>` should either build datasets in [Stage 4](stage-4-fabric-loop.md) with `fab job run "Contoso Eval.Workspace/nb_build_datasets.Notebook" -P agent_plugin_id:string=T_<agent-id>` or substitute `T_CONTOSO_COMMERCIAL_INSIGHTS` in a local gitignored copy.

### Multi-Account Loop + Sidecar Turn Timing (`notebooks/run_eval.ipynb`)

Open [`notebooks/run_eval.ipynb`](../notebooks/run_eval.ipynb) in VS Code or Jupyter on your workstation:

1. **Validates `AGENT_ID`, loads `.env`, and auto-resolves CLI v2 (`resolve_eval_cli_v2`):** Fails fast in preflight if `AGENT_ID` is still a `<...>` placeholder, loads gitignored `env/.env.dev` and `env/.env.dev.user` into the subprocess environment with UTF-8 stdio (`PYTHONIOENCODING=utf-8`, `PYTHONUTF8=1`), and resolves `M365_COPILOT_EVAL_PATH` or the highest `2.*` SemVer under `~/.wiqd/eval-versions/`.
2. **Substitutes `T_CONTOSO_COMMERCIAL_INSIGHTS` → `AGENT_ID` at run time:** Whenever `AGENT_ID` differs from `"T_CONTOSO_COMMERCIAL_INSIGHTS"`, materializes `.evals/<run_id>/prompts.<access>.effective.json` with `calls[].tool.plugin_id` updated across `ToolCallSelection` and `ToolCallExecution`, passing `-c <effective_dataset_path>` while still recording the canonical source dataset SHA-256 and `effective_dataset` in `run_manifest.json`.
3. **Sequential Call-Graph capture (`CAPTURE_CALL_GRAPH = True`):** Defaults `--concurrency 1` so each prompt executes in a clean, non-overlapping client time window.
4. **Writes sidecar `turn_timings.json` without touching `<access>-r<k>.json`:** Invokes `wiqd agent eval --json` to unwrap the raw `m365.eval.cli` JSONL stream (`data.response`), saves `<access>-r<repeat>.jsonl`, and parses `Processing item k/N` and `[A2A] Response correlation` into `.evals/<run_id>/turn_timings.json` alongside `run_manifest.json`.
5. **Summarizes locally in pandas:** Displays pass/fail/partial/error counts and per-evaluator pass rates across `numeric_match`, `forbidden_terms`, `Citations`, `Retrieval*`, and `ToolCall*`.

**Previous:** [Stage 1 — First Evaluation](stage-1-first-evaluation.md) · **Next:** [Stage 3 — LLM Judges](stage-3-llm-judges.md)
