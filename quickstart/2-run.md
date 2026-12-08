# Step 2: Run the evaluation

Run the same 15 golden questions through both front doors — **Copilot Chat** and the **declarative agent** — as each test user, using `runevals` with code checks first and an optional LLM judge second.

![One evaluation run, step by step](../docs/architecture/one-run.png)

## 1. Build fresh expected answers from the certified model

Expected numbers are calculated directly from **Contoso Sales** using DAX so the test set never drifts from the data:

- Run `nb_build_datasets` in your reviewer Fabric workspace (or trigger it with `fab job run "Contoso Eval.Workspace/nb_build_datasets.Notebook"`).
- The notebook computes expected figures for `full_access` and `emea` across `Q01`–`Q15` (14 core questions plus 1 web-grounding-off control) and writes the portable datasets to `eval_lh`.
- Pull updated datasets to your workstation if your model numbers changed. Fabric CLI rejects directory copies in both directions for OneLake, so copy each file explicitly (or set `PULL_DATASETS_FROM_FABRIC = True` in [`notebooks/run_eval.ipynb`](../notebooks/run_eval.ipynb) to pull every file listed in `manifest.json` automatically):

```powershell
fab cp "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/datasets/latest/manifest.json" evals/manifest.json
fab cp "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/datasets/latest/prompts.full_access.chat.json" evals/prompts.full_access.chat.json
fab cp "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/datasets/latest/prompts.full_access.agent.json" evals/prompts.full_access.agent.json
fab cp "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/datasets/latest/prompts.emea.chat.json" evals/prompts.emea.chat.json
fab cp "Contoso Eval.Workspace/eval_lh.Lakehouse/Files/datasets/latest/prompts.emea.agent.json" evals/prompts.emea.agent.json
```

If you are running with an LLM judge, copy the matching `prompts.<access>.<target>.judged.json` files per file the same way.

## 2. Chat vs. agent

Running the same questions through both front doors separates two different questions:

- **Copilot Chat** shows how ready your semantic model, row-level security, and SharePoint library are today without any custom agent.
- **Declarative agent** shows what your agent instructions and scoping add on top.

## 3. Run one slice directly with `runevals` (smoke test)

Use `env/.env.agent` for agent runs and `env/.env.chat` (containing `TENANT_ID` only, with no agent ID variables) for Copilot Chat runs:

```powershell
# Declarative agent — EMEA test user (keep "<your-agent-id>" quoted in PowerShell)
runevals --env agent --m365-agent-id "<your-agent-id>" --account tester.emea@contoso.com --judge-backend azure --prompts-file evals/prompts.emea.agent.json --output .evals/run-001/agent-emea-r1.json --concurrency 1

# Copilot Chat — EMEA test user (ensure NO dotenv file in the repo root or env/ defines M365_AGENT_ID, AGENT_ID, or M365_TITLE_ID)
runevals --env chat --account tester.emea@contoso.com --judge-backend azure --prompts-file evals/prompts.emea.chat.json --output .evals/run-001/chat-emea-r1.json --concurrency 1
```

> **Warning — Copilot Chat dotenv isolation:** `runevals` auto-loads `.env.local.user` and `.env` (plus `env/.env.local*`) even under `--env chat`. Before running Chat directly from the CLI, verify that **no** dotenv file in the repo root or `env/` defines `M365_AGENT_ID`, `AGENT_ID`, or `M365_TITLE_ID` — otherwise Copilot Chat runs can silently target an agent instead of standalone Chat. Running from [`notebooks/run_eval.ipynb`](../notebooks/run_eval.ipynb) checks all dotenv layers upfront and fails fast on leakage.

Repeat with `tester.full@contoso.com` and the `full_access` datasets (`evals/prompts.full_access.agent.json` and `evals/prompts.full_access.chat.json`), saving to `agent-full_access-r1.json` and `chat-full_access-r1.json`.

> **Publishing note:** Single ad-hoc `runevals` CLI commands write only individual slice JSON files without `run_manifest.json` or `gate.json`, which `nb_load_results` / `pl_load_results` load as incomplete (uncommitted). To produce the complete publishable bundle (`<target>-<access>-r<k>.json` + `run_manifest.json` + `gate.json`), run [`notebooks/run_eval.ipynb`](../notebooks/run_eval.ipynb) in Step 5 below.

## 4. Choose between two judge settings

| Setting | What runs | Judge cost |
|---|---|---|
| **Code checks only** | Exact numbers, leak/trap checks, and citations via `custom-evaluators/` (omit LLM judges from the dataset or run code-only datasets) | Free (`$0`) |
| **Code checks + LLM judge** | Adds built-in quality metrics (`Relevance`, `Coherence`, `Groundedness`, `Similarity`), plus `LLMRubric` and `answer_completeness` | Azure / Foundry judge tokens |

**Foundry judge note:** Microsoft Foundry cloud evaluation scores only the four built-in metrics (`Relevance`, `Coherence`, `Groundedness`, `Similarity`). `LLMRubric` and custom Prompty evaluators (`answer_completeness`) need a direct Azure OpenAI connection or the GitHub Copilot judge (`--judge-backend github-copilot`, covered in [Deep dives](../deep-dives/README.md) for teams without Azure).

## 5. Produce the complete publishable bundle with `notebooks/run_eval.ipynb`

Copilot answers vary from run to run, and `nb_load_results` / `pl_load_results` require `run_manifest.json` alongside every expected slice to commit a run cleanly:

- **Prompt budget:** `15 questions × 2 users × 3 repeats = 90 prompts per target per run` (`180` prompts when running both Chat and the agent).
- Open [`notebooks/run_eval.ipynb`](../notebooks/run_eval.ipynb), set `RUN_ID = "run-001"`, `TARGETS = ["chat", "agent"]`, and `REPEATS = 3`, and run all cells.
- The notebook checks all dotenv layers upfront for Chat isolation, writes the complete publishable bundle (`<target>-<access>-r<k>.json` slices, `run_manifest.json`, and `gate.json`), and can optionally upload each file to OneLake and trigger `pl_load_results` when `PUBLISH_TO_FABRIC = True`.

## 6. Re-score saved answers offline (zero Copilot credits)

Re-evaluate any saved result file without calling Copilot again:

```powershell
runevals --evaluate-only .evals/run-001/agent-emea-r1.json --judge-backend azure --output .evals/run-001/agent-emea-r1-rescored.json
```

Pass `--judge-backend github-copilot` instead of `azure` if you are evaluating without Azure. Re-scoring uses **zero Copilot credits**; code checks are free, while an Azure/Foundry judge still bills judge tokens.

**Capture provenance:** live tenant captures are labeled `capture_mode = "live_a2a"`, while bundled offline fixtures under `samples/` are transparently labeled `capture_mode = "synthetic_fixture"`.

---

**Previous:** [Step 1 — Set up](1-setup.md) · **Next:** [Step 3 — Review and improve](3-review-and-improve.md)
