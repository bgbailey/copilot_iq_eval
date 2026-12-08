# Statistics for Copilot Evaluations

A single evaluation run on 10 to 20 questions can bounce by 10 percentage points from normal model randomness alone. Three lightweight statistical tools keep release decisions honest: repeat reliability (`pass^k`), Wilson 95% confidence intervals, and cluster-level paired before/after testing.

## 1. Repeat Reliability (`pass^k`)

LLM answers and retrieval rankings are stochastic. A question that passes once can still fail on the next user ask.

- **Definition:** Run every `(user, question)` cluster `k` independent times (for example, `k = 3`). `pass^k` is the fraction of clusters that pass **all `k` repeats**, following the reliability formulation introduced in tau-bench (Yao et al., 2024, *"tau-bench: A Benchmark for Tool-Agent-User Interaction in Real-World Domains"*).
- **Why it matters:** If a prompt has an independent 80% chance of passing on any single try, its expected `pass^3` rate drops to `0.80^3 = 51.2%`. Comparing single-trial pass rate against `pass^3` separates consistently broken questions (`0/3`) from flaky ones (`1/3` or `2/3`).
- **Completeness rule:** Never compute `pass^k` on an incomplete run. If a slice failed or stopped early so some clusters have fewer than `k` repeats, block `pass^k` until the full run completes.

## 2. Wilson 95% Confidence Intervals

Small evaluation suites break the standard normal approximation (`p +/- 1.96 * SE`): at 100% pass rate it reports zero uncertainty, and near 0% or 100% it can overshoot `[0, 1]`.

Use the Wilson score interval (`z = 1.96` for 95% confidence) for any pass rate `p = passed / n`:

```text
center = (p + z^2 / (2n)) / (1 + z^2 / n)
half   = (z * sqrt((p * (1 - p) + z^2 / (4n)) / n)) / (1 + z^2 / n)
CI_95  = [max(0, center - half), min(1, center + half)]
```

Illustrative interval widths show why sample size matters:

| Passed / Total | Point Rate | Wilson 95% CI | Practical Takeaway |
|---|---:|---:|---|
| `10 / 10` | `100.0%` | `72.2% – 100.0%` | Perfect smoke run still leaves a wide plausible range. |
| `12 / 14` | `85.7%` | `60.1% – 96.0%` | Single-role slice is too noisy for small delta claims. |
| `24 / 28` | `85.7%` | `68.5% – 94.3%` | Full two-role pass narrows uncertainty noticeably. |
| `78 / 84` | `92.9%` | `85.3% – 96.7%` | Multi-repeat view (note: repeats of the same question are correlated; treat the question cluster as the independent unit for hypothesis tests). |

## 3. Paired Before/After Testing

When you compare a baseline run against a tuned candidate run on the same golden suite, every question acts as its own control. Use a **paired** comparison rather than an unpaired two-proportion test.

### Pair at the Question / Cluster Level

- **Do not treat `k` repeated trials of the same question as independent samples.** Repeated answers to `Q02` share the same prompt wording, semantic-model schema, and retrieval index. Treating `3` repeats of `14` questions as `42` independent pairs inflates the effective sample size and produces falsely tiny p-values.
- **Aggregate each `(user, question)` cluster first:**
  - For **continuous cluster scores** (each cluster's pass proportion across `k` repeats, `d_i = candidate_rate_i - baseline_rate_i`), run a paired permutation test, Wilcoxon signed-rank test, or cluster bootstrap over the `N` clusters.
  - For **binary cluster outcomes** (for example, whether cluster `i` achieved `pass^k`), count discordant clusters — `b` clusters that flipped from fail to pass and `c` clusters that flipped from pass to fail — and compute an exact two-sided McNemar test over `Binomial(b + c, 0.5)`.
- **Inspect individual flips alongside the p-value:** Even when `p` is small, check whether any cluster regressed (`c > 0`), especially on row-level security or decoy-avoidance questions.

### When You Must Never Pair Two Runs

A paired test is valid **only** when the evaluation harness stayed identical between baseline and candidate. Never pair two runs if any of the following changed:

- The golden prompts, expected responses, or grounding `context` text changed.
- Any evaluator, tolerance, threshold, or custom rubric wording changed.
- The LLM judge backend or judge model changed (including unpinned `model=auto` drift).
- The evaluated front door or target changed (for example, comparing out-of-the-box `chat` against a custom declarative `agent` is a cross-target comparison, not a same-target before/after tuning check — label it explicitly as a front-door comparison rather than a regression test).
- Either run is incomplete or uncommitted (`committed_utc` missing).

Change one tuning lever at a time — such as decoy quarantine, semantic-model AI preparation, or agent instructions — then re-run the frozen golden suite so the paired comparison proves cause and effect cleanly.
