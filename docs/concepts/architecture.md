# Architecture (Moved)

This page has been consolidated into the canonical architecture and pipeline guide:

- **[How It Works](how-it-works.md)** — Five-stage pipeline, 6-item Fabric IQ workload, GA Fabric IQ MCP, telemetry tables, and unified evidence matrix.
- **[Evidence Tiers and Verdicts](evidence-and-verdicts.md)** — `RoutingEvidence`, `CorrelationConfidence`, and verdict rules.
- **[Telemetry Schema Reference](../reference/telemetry-schema.md)** — Machine-generated `SCHEMA_VERSION = 2` schema (`src/cfeval/schema.py`).
- **ADRs**: [0001](../decisions/0001-two-backends-not-two-harnesses.md) · [0002](../decisions/0002-deterministic-first-scoring.md) · [0003](../decisions/0003-target-neutral-evidence-tiers.md) · [0004](../decisions/0004-eventhouse-telemetry-store.md)
