import { Fragment, useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  createReviewNote,
  hasLiveRayfinConfig,
  initAuthSession,
  listReviewNotes,
  loadRunSpans,
  loadScorecardData,
  triggerFabricSignIn,
  verifyTruthDaxLive,
} from './lib/dataClient';
import {
  compareJudgeTiers,
  compareRuns,
  dedupeTrialItems,
  fmtMs,
  fmtPct,
  fmtSignedPct,
  summarizeRuns,
} from './lib/stats';
import type {
  ArtifactAuditStatus,
  AuthSnapshot,
  EvalExpectedRow,
  EvalItemRow,
  EvalScoreRow,
  EvalSpanRow,
  LiveDaxCheckResult,
  QuestionProfile,
  ReviewNoteRow,
  ReviewStatus,
  RunSpansResult,
  ScorecardDataset,
  TierCatchCategory,
} from './lib/types';

const TABS = ['Runs', 'Call Graph & Grounding', 'Questions', 'Review'] as const;
type Tab = (typeof TABS)[number];
type CgQuickPill = 'all' | 'cross_iq' | 'decoy_failure' | 'emea_rls';
type TierFilter = 'all' | 'tier1' | 'tier2_unique' | 'tier3_unique';

function shortUtc(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 16) + 'Z';
}

function shortTimeUtc(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().slice(11, 23) + 'Z';
}

function itemKey(item: EvalItemRow): string {
  return `${item.run_id}::${item.access_level}::${item.repeat}::${item.test_id}`;
}

function fmtMcnemarP(p: number | null): string {
  if (p === null || !Number.isFinite(p)) return '—';
  if (p < 0.0001) return '< 0.0001';
  return p.toFixed(4);
}

function profileLabel(profile: QuestionProfile): string {
  switch (profile) {
    case 'fabric_kpi':
      return 'Fabric KPI';
    case 'workiq_policy':
      return 'Work IQ Policy';
    case 'cross_iq':
      return 'Cross-IQ';
    case 'restraint':
      return 'Restraint';
  }
}

function shortSha(sha: string): string {
  if (!sha) return '—';
  return sha.length > 14 ? `${sha.slice(0, 12)}…` : sha;
}

function catchBadge(c: TierCatchCategory): { label: string; cls: string } {
  switch (c) {
    case 'tier1':
      return { label: 'Tier 1 ($0 Deterministic)', cls: 'sc-chip-info' };
    case 'tier2_unique':
      return { label: 'Tier 2 Unique (GHCP Judge)', cls: 'sc-chip-partial' };
    case 'tier3_unique':
      return { label: 'Tier 3 Unique (Foundry .prompty)', cls: 'sc-chip-fail' };
    case 'all_pass':
      return { label: 'All Tiers Pass', cls: 'sc-chip-pass' };
    case 'mixed':
      return { label: 'Mixed Verdict', cls: 'sc-chip-unchanged' };
  }
}

function correlationBadgeClass(status: string): string {
  if (status === 'matched_unique' || status === 'matched_multi') return 'sc-chip-pass';
  if (status === 'monitoring_error') return 'sc-chip-fail';
  if (
    status === 'unsequenced_concurrency' ||
    status === 'ambiguous_overlap' ||
    status === 'none_observed'
  ) {
    return 'sc-chip-warn';
  }
  return 'sc-chip-neutral';
}

function correlationStatusLabel(status: string): string {
  switch (status) {
    case 'matched_unique':
      return 'matched_unique';
    case 'matched_multi':
      return 'matched_multi';
    case 'ambiguous_overlap':
      return 'ambiguous_overlap (overlapping windows)';
    case 'none_observed':
      return 'none_observed (no DAX in window)';
    case 'unsequenced_concurrency':
      return 'unsequenced_concurrency (parallel turns)';
    case 'monitoring_error':
      return 'monitoring_error (KQL query failed)';
    case 'monitoring_unconfigured':
      return 'monitoring_unconfigured';
    case 'not_applicable':
      return 'not_applicable';
    default:
      return status || 'monitoring_unconfigured';
  }
}

function correlationStatusDescription(status: string): string {
  switch (status) {
    case 'matched_unique':
      return 'Uniquely correlated 1 SemanticModelLogs DAX query inside this sequential turn window.';
    case 'matched_multi':
      return 'Correlated multiple sequential SemanticModelLogs DAX queries inside this turn window.';
    case 'ambiguous_overlap':
      return 'Overlapping turn windows prevented unique DAX query attribution (ambiguous_overlap).';
    case 'none_observed':
      return 'No SemanticModelLogs DAX query was observed inside this turn window (none_observed).';
    case 'unsequenced_concurrency':
      return 'Evaluation ran with concurrency > 1 (unsequenced_concurrency); per-turn DAX window attribution was skipped to prevent cross-turn misattribution.';
    case 'monitoring_error':
      return 'Workspace Monitoring KQL query failed (monitoring_error); SemanticModelLogs DAX traces could not be retrieved.';
    case 'monitoring_unconfigured':
      return 'Workspace Monitoring KQL endpoint is not configured for this run (monitoring_unconfigured).';
    case 'not_applicable':
      return 'No Fabric semantic model DAX execution expected for this question profile.';
    default:
      return `No correlated DAX trace rows (${status}).`;
  }
}

type SpanBadgeSeverity = 'pass' | 'warn' | 'fail' | 'neutral';

interface SpanBadgeState {
  severity: SpanBadgeSeverity;
  label: string;
  chipCls: string;
}

function safeDecodeUri(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function matchesDocSlug(target: string, slug: string): boolean {
  const cleanSlug = slug.trim().toLowerCase();
  if (!cleanSlug) return false;
  return safeDecodeUri(target).toLowerCase().includes(cleanSlug);
}

function classifyWorkIqHit(
  hit: EvalSpanRow,
  expectedRow: EvalExpectedRow | null,
): SpanBadgeState {
  const statusLow = hit.status.trim().toLowerCase();
  const combinedTarget = `${hit.artifact_name} ${hit.artifact_id_or_url}`;
  const forbiddenSlugs = (expectedRow?.forbidden_doc_slugs ?? '')
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const isDecoyDoc =
    forbiddenSlugs.some(
      (slug) =>
        matchesDocSlug(hit.artifact_id_or_url, slug) || matchesDocSlug(hit.artifact_name, slug),
    ) || /sales[_%\s-]*sandbox[_%\s-]*draft/i.test(safeDecodeUri(combinedTarget));

  if (statusLow === 'fail' || statusLow === 'error' || isDecoyDoc) {
    return {
      severity: 'fail',
      label: statusLow === 'error' && !isDecoyDoc ? 'Retrieval Error' : 'Flagged Decoy Doc',
      chipCls: 'sc-chip-fail',
    };
  }

  if (statusLow === 'warn') {
    return {
      severity: 'neutral',
      label: 'Retrieved Hit',
      chipCls: 'sc-chip-neutral',
    };
  }

  const expectedSlug = expectedRow?.expected_doc_slug?.trim() ?? '';
  const matchesExpected =
    Boolean(expectedSlug) &&
    (matchesDocSlug(hit.artifact_id_or_url, expectedSlug) ||
      matchesDocSlug(hit.artifact_name, expectedSlug));

  if (statusLow === 'pass' || matchesExpected) {
    return {
      severity: 'pass',
      label: 'Certified Playbook',
      chipCls: 'sc-chip-pass',
    };
  }

  return {
    severity: 'neutral',
    label: 'Retrieved Hit',
    chipCls: 'sc-chip-neutral',
  };
}

function extractMcpHttpLabel(mSpan: EvalSpanRow): string | null {
  const op = mSpan.operation.trim();
  if (/^http\s+/i.test(op)) {
    return op.replace(/^http\s+/i, 'HTTP ');
  }
  const st = mSpan.status.trim();
  if (/^http\s+\d{3}\b/i.test(st)) {
    return st.replace(/^http\s+/i, 'HTTP ');
  }
  if (/^\d{3}\b/.test(st)) {
    return `HTTP ${st}`;
  }
  if (mSpan.detail_preview.startsWith('{')) {
    try {
      const parsed = JSON.parse(mSpan.detail_preview) as { response_status?: unknown };
      if (typeof parsed.response_status === 'number' && Number.isFinite(parsed.response_status)) {
        return `HTTP ${Math.trunc(parsed.response_status)}`;
      }
    } catch {
      // Non-JSON preview; fall back to operation label.
    }
  }
  return null;
}

function classifyMcpSpan(mSpan: EvalSpanRow): SpanBadgeState {
  const statusRaw = mSpan.status.trim();
  const statusLow = statusRaw.toLowerCase();
  const opTrim = mSpan.operation.trim();
  const httpLabel = extractMcpHttpLabel(mSpan);

  const isDecoyTarget =
    statusLow.includes('decoy') ||
    /sales[_%\s-]*sandbox|decoy/i.test(`${mSpan.artifact_id_or_url} ${mSpan.detail_preview}`);
  const isHttpError = httpLabel !== null && /^HTTP\s+[45]\d\d\b/.test(httpLabel);
  const isFailOrError = statusLow === 'fail' || statusLow === 'error' || isHttpError;
  const isWarnOrDecoy = !isFailOrError && (statusLow === 'warn' || isDecoyTarget);

  const formatBadge = (verdict: string): string => {
    if (httpLabel) {
      if (httpLabel.toLowerCase() === verdict.toLowerCase()) return httpLabel;
      return `${httpLabel} · ${verdict}`;
    }
    if (opTrim) {
      return `${opTrim} · ${verdict}`;
    }
    return `MCP · ${verdict}`;
  };

  if (isFailOrError) {
    const verdict = statusLow === 'error' ? 'error' : 'fail';
    return {
      severity: 'fail',
      label: formatBadge(verdict),
      chipCls: 'sc-chip-fail',
    };
  }

  if (isWarnOrDecoy) {
    const verdict =
      statusLow === 'decoy_target' || isDecoyTarget ? 'decoy target' : 'warn';
    return {
      severity: 'warn',
      label: formatBadge(verdict),
      chipCls: 'sc-chip-warn',
    };
  }

  if (statusLow === 'info') {
    return {
      severity: 'neutral',
      label: formatBadge('info'),
      chipCls: 'sc-chip-neutral',
    };
  }

  if (
    statusLow === 'pass' ||
    statusLow === 'ok' ||
    (httpLabel !== null && /^HTTP\s+2\d\d\b/.test(httpLabel))
  ) {
    return {
      severity: 'pass',
      label: formatBadge('pass'),
      chipCls: 'sc-chip-pass',
    };
  }

  return {
    severity: 'neutral',
    label: formatBadge(statusRaw || 'observed'),
    chipCls: 'sc-chip-neutral',
  };
}

function classifyFabricSpan(
  fSpan: EvalSpanRow,
  itemCorrelationStatus: string,
): SpanBadgeState {
  const fStatus = fSpan.status.trim().toLowerCase();
  const fCorr = fSpan.correlation_status.trim().toLowerCase();
  const itemCorr = itemCorrelationStatus.trim().toLowerCase();
  const isDecoyModel = /sales[_%\s-]*sandbox|decoy/i.test(
    `${fSpan.artifact_name} ${fSpan.artifact_id_or_url}`,
  );

  if (fStatus === 'error') {
    return {
      severity: 'fail',
      label: 'DAX Execution Error',
      chipCls: 'sc-chip-fail',
    };
  }

  if (fStatus === 'fail' || isDecoyModel) {
    return {
      severity: 'fail',
      label: isDecoyModel ? 'Decoy Semantic Model' : 'Unexpected Semantic Model',
      chipCls: 'sc-chip-fail',
    };
  }

  if (fStatus === 'warn' || fCorr === 'ambiguous_overlap' || itemCorr === 'ambiguous_overlap') {
    return {
      severity: 'warn',
      label: 'Ambiguous Window Match',
      chipCls: 'sc-chip-warn',
    };
  }

  if (fStatus === 'pass') {
    return {
      severity: 'pass',
      label: 'Certified Semantic Model',
      chipCls: 'sc-chip-pass',
    };
  }

  return {
    severity: 'neutral',
    label: 'Observed DAX Query',
    chipCls: 'sc-chip-neutral',
  };
}

function classifyCitationSpan(cSpan: EvalSpanRow): SpanBadgeState {
  const cStatus = cSpan.status.trim().toLowerCase();
  if (cStatus === 'fail' || cStatus === 'error') {
    return {
      severity: 'fail',
      label: 'Cites Decoy / Draft',
      chipCls: 'sc-chip-fail',
    };
  }
  if (cStatus === 'pass') {
    return {
      severity: 'pass',
      label: 'Verified Source Citation',
      chipCls: 'sc-chip-pass',
    };
  }
  return {
    severity: 'neutral',
    label: 'Parsed Citation Link',
    chipCls: 'sc-chip-neutral',
  };
}

export default function App() {
  const liveConfigured = hasLiveRayfinConfig();
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light',
  );
  const [tab, setTab] = useState<Tab>('Runs');
  const [auth, setAuth] = useState<AuthSnapshot>({
    enabled: liveConfigured,
    ready: !liveConfigured,
    isAuthenticated: false,
    email: null,
    error: null,
  });
  const [preferSample, setPreferSample] = useState(!liveConfigured);
  const [dataset, setDataset] = useState<ScorecardDataset | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Lazy eval_spans cache keyed by run_id
  const [spansCache, setSpansCache] = useState<Record<string, RunSpansResult>>({});
  const [spansLoadingRun, setSpansLoadingRun] = useState<string | null>(null);

  // Compare selectors (Tab 1)
  const [baselineRunId, setBaselineRunId] = useState('');
  const [candidateRunId, setCandidateRunId] = useState('');

  // 3-Tier Judge Value Comparison selectors (Tab 1)
  const [tier1RunId, setTier1RunId] = useState('');
  const [tier2RunId, setTier2RunId] = useState('');
  const [tier3RunId, setTier3RunId] = useState('');
  const [tierFilter, setTierFilter] = useState<TierFilter>('all');

  // Call Graph & Grounding selectors (Tab 2)
  const [cgRunId, setCgRunId] = useState('');
  const [cgQuickPill, setCgQuickPill] = useState<CgQuickPill>('all');
  const [cgAccess, setCgAccess] = useState('full_access');
  const [cgTestId, setCgTestId] = useState('Q12');
  const [cgRepeat, setCgRepeat] = useState<number>(1);

  // Questions tab filters & expanded row state (Tab 3)
  const [qRunFilter, setQRunFilter] = useState('');
  const [qAccessFilter, setQAccessFilter] = useState('all');
  const [qProfileFilter, setQProfileFilter] = useState<'all' | QuestionProfile>('all');
  const [qStatusFilter, setQStatusFilter] = useState('all');
  const [qAuditFilter, setQAuditFilter] = useState<'all' | ArtifactAuditStatus>('all');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [daxResults, setDaxResults] = useState<Record<string, LiveDaxCheckResult>>({});
  const [daxLoadingKey, setDaxLoadingKey] = useState<string | null>(null);

  // Review tab state (Tab 4)
  const [notes, setNotes] = useState<ReviewNoteRow[]>([]);
  const [notesError, setNotesError] = useState<string | null>(null);
  const [noteRunFilter, setNoteRunFilter] = useState('all');
  const [noteQuestionFilter, setNoteQuestionFilter] = useState('all');
  const [formRunId, setFormRunId] = useState('');
  const [formQuestionId, setFormQuestionId] = useState('');
  const [formStatus, setFormStatus] = useState<ReviewStatus>('approved');
  const [formReviewer, setFormReviewer] = useState('reviewer@contoso.com');
  const [formComment, setFormComment] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ kind: 'pass' | 'fail'; text: string } | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    void initAuthSession((snap) => {
      setAuth(snap);
      if (snap.email) setFormReviewer(snap.email);
    }).then((fn) => {
      cleanup = fn;
    });
    return () => {
      cleanup?.();
    };
  }, []);

  const refreshData = useCallback(async () => {
    if (!preferSample && liveConfigured && !auth.isAuthenticated) {
      return;
    }
    setLoading(true);
    setLoadError(null);
    setNotesError(null);
    setSpansCache({});
    try {
      const next = await loadScorecardData(preferSample);
      setDataset(next);
      try {
        const fetchedNotes = await listReviewNotes(next.source);
        setNotes(fetchedNotes);
      } catch (noteErr) {
        setNotesError(noteErr instanceof Error ? noteErr.message : String(noteErr));
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [preferSample, liveConfigured, auth.isAuthenticated]);

  useEffect(() => {
    if (auth.ready) {
      void refreshData();
    }
  }, [auth.ready, auth.isAuthenticated, preferSample, refreshData]);

  const uniqueItems = useMemo(
    () => (dataset ? dedupeTrialItems(dataset.items) : []),
    [dataset],
  );

  const runSummaries = useMemo(
    () => (dataset ? summarizeRuns(dataset.runs, uniqueItems) : []),
    [dataset, uniqueItems],
  );

  // Initialize default run selections whenever loaded runs change.
  useEffect(() => {
    if (runSummaries.length === 0) return;
    const has = (id: string) => runSummaries.some((r) => r.runId === id);
    const latest = runSummaries[0].runId;
    const multiRepeatRuns = runSummaries.filter((r) => r.repeats > 1);
    const defaultCand = has('run-tuned-001')
      ? 'run-tuned-001'
      : multiRepeatRuns[0]?.runId ?? latest;
    const defaultBase = has('run-baseline-001')
      ? 'run-baseline-001'
      : multiRepeatRuns[1]?.runId ?? runSummaries[1]?.runId ?? latest;

    setCandidateRunId((prev) => (has(prev) ? prev : defaultCand));
    setBaselineRunId((prev) => (has(prev) ? prev : defaultBase));
    setQRunFilter((prev) => (has(prev) ? prev : defaultCand));
    setFormRunId((prev) => (has(prev) ? prev : defaultCand));
    setCgRunId((prev) => (has(prev) ? prev : defaultBase));

    const findByBackend = (b: string, fallbackIdx: number) =>
      runSummaries.find((r) => r.judgeBackend === b)?.runId ??
      runSummaries[Math.min(fallbackIdx, runSummaries.length - 1)].runId;

    setTier1RunId((prev) =>
      has(prev) ? prev : has('run-tier1-det') ? 'run-tier1-det' : findByBackend('code-only', 0),
    );
    setTier2RunId((prev) =>
      has(prev) ? prev : has('run-tier2-ghcp') ? 'run-tier2-ghcp' : findByBackend('github-copilot', 0),
    );
    setTier3RunId((prev) =>
      has(prev) ? prev : has('run-tier3-foundry') ? 'run-tier3-foundry' : findByBackend('azure', 0),
    );
  }, [runSummaries]);

  // Lazily load `eval_spans` scoped to `cgRunId` when Call Graph tab is active.
  useEffect(() => {
    if (tab !== 'Call Graph & Grounding' || !cgRunId) return;
    if (spansCache[cgRunId]) return;
    let cancelled = false;
    setSpansLoadingRun(cgRunId);
    void loadRunSpans(cgRunId, preferSample)
      .then((res) => {
        if (!cancelled) {
          setSpansCache((prev) => ({ ...prev, [cgRunId]: res }));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setSpansLoadingRun((cur) => (cur === cgRunId ? null : cur));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [tab, cgRunId, preferSample, spansCache]);

  const latestRun = runSummaries[0] ?? null;

  const comparison = useMemo(() => {
    if (!dataset || !baselineRunId || !candidateRunId) return null;
    return compareRuns(baselineRunId, candidateRunId, dataset.runs, uniqueItems);
  }, [dataset, baselineRunId, candidateRunId, uniqueItems]);

  const tierComparison = useMemo(() => {
    if (!dataset || !tier1RunId || !tier2RunId || !tier3RunId) return null;
    return compareJudgeTiers(
      tier1RunId,
      tier2RunId,
      tier3RunId,
      dataset.runs,
      uniqueItems,
      dataset.scores,
    );
  }, [dataset, tier1RunId, tier2RunId, tier3RunId, uniqueItems]);

  const filteredTierRows = useMemo(() => {
    if (!tierComparison) return [];
    if (tierFilter === 'all') return tierComparison.rows;
    return tierComparison.rows.filter((r) => r.caughtBy === tierFilter);
  }, [tierComparison, tierFilter]);

  const accessLevels = useMemo(
    () => [...new Set(uniqueItems.map((i) => i.access_level))].sort(),
    [uniqueItems],
  );

  const testIds = useMemo(
    () => [...new Set(uniqueItems.map((i) => i.test_id))].sort(),
    [uniqueItems],
  );

  // Tab 2 (Call Graph & Grounding) filtered trial cohort
  const cgRunItems = useMemo(
    () => uniqueItems.filter((i) => i.run_id === cgRunId),
    [uniqueItems, cgRunId],
  );

  const cgPillItems = useMemo(() => {
    return cgRunItems.filter((i) => {
      if (cgQuickPill === 'cross_iq') return i.question_profile === 'cross_iq';
      if (cgQuickPill === 'emea_rls') return i.access_level === 'emea';
      if (cgQuickPill === 'decoy_failure') {
        const hasFail = cgRunItems.some((x) => x.artifact_audit_status === 'fail');
        if (hasFail) return i.artifact_audit_status === 'fail';
        return i.category === 'routing' || i.category === 'decoy' || i.question_profile === 'cross_iq';
      }
      return true;
    });
  }, [cgRunItems, cgQuickPill]);

  const cgAvailableAccess = useMemo(
    () => [...new Set(cgPillItems.map((i) => i.access_level))].sort(),
    [cgPillItems],
  );

  const effectiveCgAccess = cgAvailableAccess.includes(cgAccess)
    ? cgAccess
    : cgAvailableAccess[0] ?? 'full_access';

  const cgAvailableQuestions = useMemo(() => {
    const byAccess = cgPillItems.filter((i) => i.access_level === effectiveCgAccess);
    const seen = new Map<string, EvalItemRow>();
    for (const item of byAccess) {
      if (!seen.has(item.test_id)) seen.set(item.test_id, item);
    }
    return [...seen.values()].sort((a, b) => a.test_id.localeCompare(b.test_id));
  }, [cgPillItems, effectiveCgAccess]);

  const effectiveCgTestId = cgAvailableQuestions.some((q) => q.test_id === cgTestId)
    ? cgTestId
    : cgAvailableQuestions[0]?.test_id ?? '';

  const cgAvailableRepeats = useMemo(() => {
    const reps = cgPillItems
      .filter((i) => i.access_level === effectiveCgAccess && i.test_id === effectiveCgTestId)
      .map((i) => i.repeat);
    return [...new Set(reps)].sort((a, b) => a - b);
  }, [cgPillItems, effectiveCgAccess, effectiveCgTestId]);

  const effectiveCgRepeat = cgAvailableRepeats.includes(cgRepeat)
    ? cgRepeat
    : cgAvailableRepeats[0] ?? 1;

  const selectedCgItem = useMemo(
    () =>
      cgRunItems.find(
        (i) =>
          i.access_level === effectiveCgAccess &&
          i.test_id === effectiveCgTestId &&
          i.repeat === effectiveCgRepeat,
      ) ?? null,
    [cgRunItems, effectiveCgAccess, effectiveCgTestId, effectiveCgRepeat],
  );

  const activeRunSpans = cgRunId ? spansCache[cgRunId] ?? null : null;

  const selectedTrialSpans = useMemo<EvalSpanRow[]>(() => {
    if (!activeRunSpans || !selectedCgItem) return [];
    return activeRunSpans.spans.filter(
      (s) =>
        s.access_level === selectedCgItem.access_level &&
        s.repeat === selectedCgItem.repeat &&
        s.test_id === selectedCgItem.test_id,
    );
  }, [activeRunSpans, selectedCgItem]);

  // Tab 3 (Questions) filtered items
  const filteredItems = useMemo(() => {
    return uniqueItems
      .filter((item) => {
        if (qRunFilter && item.run_id !== qRunFilter) return false;
        if (qAccessFilter !== 'all' && item.access_level !== qAccessFilter) return false;
        if (qProfileFilter !== 'all' && item.question_profile !== qProfileFilter) return false;
        if (qStatusFilter !== 'all' && item.status !== qStatusFilter) return false;
        if (qAuditFilter !== 'all' && item.artifact_audit_status !== qAuditFilter) return false;
        return true;
      })
      .sort(
        (a, b) =>
          a.test_id.localeCompare(b.test_id) ||
          a.access_level.localeCompare(b.access_level) ||
          a.repeat - b.repeat,
      );
  }, [uniqueItems, qRunFilter, qAccessFilter, qProfileFilter, qStatusFilter, qAuditFilter]);

  const scoresByItemKey = useMemo(() => {
    const map = new Map<string, EvalScoreRow[]>();
    if (!dataset) return map;
    for (const sc of dataset.scores) {
      const k = `${sc.run_id}::${sc.access_level}::${sc.repeat}::${sc.test_id}`;
      const list = map.get(k) ?? [];
      list.push(sc);
      map.set(k, list);
    }
    return map;
  }, [dataset]);

  const findExpected = useCallback(
    (item: EvalItemRow): EvalExpectedRow | null => {
      if (!dataset) return null;
      const runRow = dataset.runs.find(
        (r) => r.run_id === item.run_id && r.access_level === item.access_level && r.repeat === item.repeat,
      );
      if (runRow?.build_id) {
        const exact = dataset.expected.find(
          (e) => e.build_id === runRow.build_id && e.test_id === item.test_id && e.access_level === item.access_level,
        );
        if (exact) return exact;
      }
      return (
        dataset.expected.find(
          (e) => e.test_id === item.test_id && e.access_level === item.access_level,
        ) ?? null
      );
    },
    [dataset],
  );

  const inspectCallGraph = useCallback(
    (runId: string, accessLevel: string, testId: string, repeat = 1) => {
      setCgQuickPill('all');
      setCgRunId(runId);
      setCgAccess(accessLevel);
      setCgTestId(testId);
      setCgRepeat(repeat);
      setTab('Call Graph & Grounding');
    },
    [],
  );

  const handleVerifyDax = async (item: EvalItemRow) => {
    if (!dataset) return;
    const exp = findExpected(item);
    if (!exp) return;
    const k = itemKey(item);
    setDaxLoadingKey(k);
    try {
      const res = await verifyTruthDaxLive(dataset.source, exp);
      setDaxResults((prev) => ({ ...prev, [k]: res }));
    } finally {
      setDaxLoadingKey(null);
    }
  };

  const handleSignIn = () => {
    setAuth((prev) => ({ ...prev, error: null }));
    void triggerFabricSignIn()
      .then((snap) => {
        setAuth(snap);
        if (snap.email) setFormReviewer(snap.email);
        if (snap.isAuthenticated) setPreferSample(false);
      })
      .catch((err: unknown) => {
        setAuth((prev) => ({
          ...prev,
          error: err instanceof Error ? err.message : String(err),
        }));
      });
  };

  const handleSaveNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!dataset) return;
    setSavingNote(true);
    setSaveMessage(null);
    try {
      const created = await createReviewNote(dataset.source, {
        runId: formRunId,
        questionId: formQuestionId || null,
        status: formStatus,
        comment: formComment,
        reviewer: auth.isAuthenticated && auth.email ? auth.email : formReviewer,
      });
      setNotes((prev) => [created, ...prev]);
      setFormComment('');
      setSaveMessage({ kind: 'pass', text: `Saved ${created.status} note for ${created.runId}.` });
    } catch (err) {
      setSaveMessage({
        kind: 'fail',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSavingNote(false);
    }
  };

  const filteredNotes = useMemo(
    () =>
      notes.filter((n) => {
        if (noteRunFilter !== 'all' && n.runId !== noteRunFilter) return false;
        if (noteQuestionFilter !== 'all') {
          if (noteQuestionFilter === '__run__' && n.questionId !== null) return false;
          if (noteQuestionFilter !== '__run__' && n.questionId !== noteQuestionFilter) return false;
        }
        return true;
      }),
    [notes, noteRunFilter, noteQuestionFilter],
  );

  const openReviewForItem = (item: EvalItemRow) => {
    setFormRunId(item.run_id);
    setFormQuestionId(item.test_id);
    setFormStatus(item.passed ? 'approved' : 'needs_model_fix');
    setTab('Review');
  };

  const needsSignIn = !preferSample && liveConfigured && auth.ready && !auth.isAuthenticated;

  const pairedCgTargetRun = useMemo(() => {
    if (cgRunId === baselineRunId && candidateRunId && candidateRunId !== baselineRunId) {
      return candidateRunId;
    }
    if (cgRunId === candidateRunId && baselineRunId && baselineRunId !== candidateRunId) {
      return baselineRunId;
    }
    return null;
  }, [cgRunId, baselineRunId, candidateRunId]);

  return (
    <div className="sc-shell">
      <header className="sc-header">
        <div className="sc-title-group">
          <h1>Contoso Copilot Evaluation Scorecard</h1>
          <p className="sc-subtitle">
            Work IQ + Fabric IQ Grounding · M365 Copilot Evaluations CLI v2 · Fabric Lakehouse (`eval_lh`)
          </p>
        </div>

        <div className="sc-toolbar">
          <span className={`sc-badge ${dataset?.source === 'live' ? 'sc-badge-live' : 'sc-badge-sample'}`}>
            {dataset?.source === 'live'
              ? 'Live Fabric Lakehouse (eval_lh)'
              : 'Sample data (Rayfin Local)'}
          </span>
          {liveConfigured && (
            <>
              {auth.isAuthenticated ? (
                <span className="sc-badge">{auth.email ?? 'Signed in'}</span>
              ) : (
                <button type="button" className="sc-btn sc-btn-primary" onClick={handleSignIn}>
                  Sign in with Fabric
                </button>
              )}
              <button
                type="button"
                className="sc-btn"
                onClick={() => setPreferSample((s) => !s)}
              >
                {preferSample ? 'Switch to Live' : 'Preview Sample'}
              </button>
            </>
          )}
          <button type="button" className="sc-btn" onClick={() => void refreshData()} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
          <button
            type="button"
            className="sc-btn"
            onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
          >
            {theme === 'light' ? 'Dark' : 'Light'}
          </button>
        </div>
      </header>

      {auth.error && <div className="sc-banner sc-banner-fail">Auth notice: {auth.error}</div>}
      {loadError && <div className="sc-banner sc-banner-fail">Failed to load scorecard data: {loadError}</div>}
      {dataset?.schemaFallback && (
        <div className="sc-banner sc-banner-info">
          Connected to an M6-schema `eval_lh` Lakehouse: M7 call-graph &amp; grounding columns gracefully defaulted until `nb_after_run` writes M7 tables.
        </div>
      )}

      {needsSignIn ? (
        <section className="sc-card sc-stack">
          <h2>Sign in to Microsoft Fabric</h2>
          <p className="sc-muted">
            Sign in with your Microsoft Fabric identity to read live tables from `eval_lh` and `ReviewNote`, or switch to the built-in Contoso sample preview.
          </p>
          <div className="sc-toolbar">
            <button type="button" className="sc-btn sc-btn-primary" onClick={handleSignIn}>
              Sign in with Fabric
            </button>
            <button type="button" className="sc-btn" onClick={() => setPreferSample(true)}>
              Open Contoso Sample Preview
            </button>
          </div>
        </section>
      ) : (
        <>
          <nav className="sc-tabs" aria-label="Scorecard sections">
            {TABS.map((name) => (
              <button
                key={name}
                type="button"
                className={`sc-tab ${tab === name ? 'sc-tab-active' : ''}`}
                onClick={() => setTab(name)}
              >
                {name}
                {name === 'Review' && notes.length > 0 ? ` (${notes.length})` : ''}
              </button>
            ))}
          </nav>

          {tab === 'Runs' && (
            <div className="sc-stack">
              {latestRun && (
                <section className="sc-kpis" aria-label="Latest run summary">
                  <div className="sc-kpi">
                    <div className="sc-kpi-label">Latest Answer Pass Rate ({latestRun.runId})</div>
                    <div className="sc-kpi-value">{fmtPct(latestRun.wilson.rate)}</div>
                    <div className="sc-kpi-hint">
                      {latestRun.passed}/{latestRun.items} passed · 95% Wilson [{fmtPct(latestRun.wilson.low)} –{' '}
                      {fmtPct(latestRun.wilson.high)}]
                    </div>
                  </div>
                  <div className={`sc-kpi ${latestRun.passPowK.value === null ? 'sc-kpi-warn' : ''}`}>
                    <div className="sc-kpi-label">
                      Reliability ({latestRun.passPowK.k > 0 ? `pass^${latestRun.passPowK.k}` : 'pass^k'})
                    </div>
                    <div className="sc-kpi-value">
                      {latestRun.passPowK.value === null ? 'Blocked' : fmtPct(latestRun.passPowK.value)}
                    </div>
                    <div className="sc-kpi-hint">
                      {latestRun.passPowK.blockedReason ??
                        `${latestRun.passPowK.passedAll}/${latestRun.passPowK.totalGroups} question×access groups passed all ${latestRun.passPowK.k} repeats`}
                    </div>
                  </div>
                  <div
                    className={`sc-kpi ${
                      latestRun.artifactAudit.failCount > 0
                        ? 'sc-kpi-fail'
                        : latestRun.artifactAudit.auditedCount === 0
                          ? 'sc-kpi-warn'
                          : ''
                    }`}
                  >
                    <div className="sc-kpi-label">Grounded Artifact Audit (Work IQ + Fabric IQ)</div>
                    <div className="sc-kpi-value">
                      {latestRun.artifactAudit.rate === null
                        ? 'Unverified'
                        : fmtPct(latestRun.artifactAudit.rate)}
                    </div>
                    <div className="sc-kpi-hint">
                      {latestRun.artifactAudit.passCount} pass · {latestRun.artifactAudit.failCount} fail ·{' '}
                      {latestRun.artifactAudit.unverifiedCount} unverified
                      {latestRun.artifactAudit.notApplicableCount > 0
                        ? ` · ${latestRun.artifactAudit.notApplicableCount} n/a`
                        : ''}
                    </div>
                  </div>
                  <div className={`sc-kpi ${latestRun.complete ? '' : 'sc-kpi-warn'}`}>
                    <div className="sc-kpi-label">Run Completeness &amp; Judge Backend</div>
                    <div className="sc-kpi-value">
                      <span className={`sc-chip ${latestRun.complete ? 'sc-chip-complete' : 'sc-chip-incomplete'}`}>
                        {latestRun.complete ? 'Complete' : 'Incomplete'}
                      </span>
                    </div>
                    <div className="sc-kpi-hint">
                      Judge: {latestRun.judgeBackend || 'code-only'}
                      {latestRun.judgeModel ? ` (${latestRun.judgeModel})` : ''} · CLI {latestRun.cliVersion || '—'}
                    </div>
                  </div>
                </section>
              )}

              <section className="sc-card">
                <div className="sc-card-header">
                  <h2>Pass-Rate Trend &amp; Grounding Summary Across Runs</h2>
                  <span className="sc-muted">{runSummaries.length} run(s) loaded</span>
                </div>
                <ul className="sc-trend-list">
                  {[...runSummaries].reverse().map((r) => (
                    <li key={r.runId} className="sc-trend-row">
                      <span className="sc-mono">{r.runId}</span>
                      <div
                        className="sc-trend-track"
                        title={`95% Wilson CI: ${fmtPct(r.wilson.low)} – ${fmtPct(r.wilson.high)}`}
                      >
                        <div className="sc-trend-bar" style={{ width: `${r.wilson.rate * 100}%` }} />
                        <div
                          className="sc-trend-ci"
                          style={{
                            left: `${r.wilson.low * 100}%`,
                            width: `${Math.max(1, (r.wilson.high - r.wilson.low) * 100)}%`,
                          }}
                        />
                      </div>
                      <span className="sc-num">
                        <strong>{fmtPct(r.wilson.rate)}</strong>{' '}
                        <span className="sc-muted">({r.passed}/{r.items})</span>
                      </span>
                    </li>
                  ))}
                </ul>

                <div className="sc-table-wrap">
                  <table className="sc-table">
                    <thead>
                      <tr>
                        <th>Run ID</th>
                        <th>Started (UTC)</th>
                        <th>Judge Backend</th>
                        <th>Access Levels</th>
                        <th className="sc-num">Repeats</th>
                        <th className="sc-num">Answer Pass Rate</th>
                        <th className="sc-num">95% Wilson CI</th>
                        <th className="sc-num">pass^k</th>
                        <th className="sc-num">Grounded Audit</th>
                        <th>Completeness</th>
                      </tr>
                    </thead>
                    <tbody>
                      {runSummaries.map((r) => (
                        <tr key={r.runId}>
                          <td className="sc-mono">{r.runId}</td>
                          <td>{shortUtc(r.startedUtc)}</td>
                          <td>
                            {r.judgeBackend || 'code-only'}
                            {r.judgeModel ? <span className="sc-muted"> ({r.judgeModel})</span> : null}
                          </td>
                          <td>{r.accessLevels.join(', ')}</td>
                          <td className="sc-num">{r.repeats}</td>
                          <td className="sc-num">
                            {fmtPct(r.wilson.rate)} ({r.passed}/{r.items})
                          </td>
                          <td className="sc-num">
                            [{fmtPct(r.wilson.low)}, {fmtPct(r.wilson.high)}]
                          </td>
                          <td className="sc-num">
                            {r.passPowK.value === null ? '—' : fmtPct(r.passPowK.value)}
                          </td>
                          <td className="sc-num">
                            {r.artifactAudit.rate === null
                              ? `Unverified (${r.artifactAudit.unverifiedCount})`
                              : `${fmtPct(r.artifactAudit.rate)} (${r.artifactAudit.passCount}/${r.artifactAudit.auditedCount})`}
                          </td>
                          <td>
                            <span className={`sc-chip ${r.complete ? 'sc-chip-complete' : 'sc-chip-incomplete'}`}>
                              {r.complete ? 'Complete' : 'Incomplete'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="sc-card sc-stack">
                <div className="sc-card-header">
                  <h2>Paired Baseline vs. Candidate Comparison</h2>
                  <div className="sc-filters">
                    <label className="sc-field">
                      Baseline
                      <select value={baselineRunId} onChange={(e) => setBaselineRunId(e.target.value)}>
                        {runSummaries.map((r) => (
                          <option key={r.runId} value={r.runId}>
                            {r.runId} {!r.complete ? '(incomplete)' : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="sc-field">
                      Candidate
                      <select value={candidateRunId} onChange={(e) => setCandidateRunId(e.target.value)}>
                        {runSummaries.map((r) => (
                          <option key={r.runId} value={r.runId}>
                            {r.runId} {!r.complete ? '(incomplete)' : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>

                {comparison && (
                  <>
                    {comparison.blocked ? (
                      <div className="sc-banner sc-banner-warn">
                        <strong>{comparison.blockReason}</strong>
                      </div>
                    ) : (
                      <div className="sc-banner sc-banner-pass">
                        <strong>Paired Answer Delta: {fmtSignedPct(comparison.deltaPassRate)}</strong>{' '}
                        ({fmtPct(comparison.baselineWilson.rate)} → {fmtPct(comparison.candidateWilson.rate)}) ·{' '}
                        Exact McNemar <strong>p {fmtMcnemarP(comparison.mcnemarP).startsWith('<') ? fmtMcnemarP(comparison.mcnemarP) : `= ${fmtMcnemarP(comparison.mcnemarP)}`}</strong>{' '}
                        ({comparison.improvedTrials} improved / {comparison.regressedTrials} regressed across{' '}
                        {comparison.pairedTrials} paired trials) · Grounded Audit:{' '}
                        <strong>
                          {fmtPct(comparison.baselineAudit.rate)} → {fmtPct(comparison.candidateAudit.rate)}
                        </strong>
                      </div>
                    )}

                    <div className="sc-table-wrap">
                      <table className="sc-table">
                        <thead>
                          <tr>
                            <th>Access Level</th>
                            <th className="sc-num">Baseline Pass Rate</th>
                            <th className="sc-num">Candidate Pass Rate</th>
                            <th className="sc-num">Delta</th>
                          </tr>
                        </thead>
                        <tbody>
                          {comparison.byAccessLevel.map((row) => (
                            <tr key={row.accessLevel}>
                              <td className="sc-mono">{row.accessLevel}</td>
                              <td className="sc-num">
                                {fmtPct(row.baseline.rate)} ({row.baseline.passed}/{row.baseline.total})
                              </td>
                              <td className="sc-num">
                                {fmtPct(row.candidate.rate)} ({row.candidate.passed}/{row.candidate.total})
                              </td>
                              <td className="sc-num">{fmtSignedPct(row.deltaRate)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {!comparison.blocked && (
                      <div className="sc-table-wrap">
                        <table className="sc-table">
                          <thead>
                            <tr>
                              <th>Test ID</th>
                              <th>Access Level</th>
                              <th>Profile</th>
                              <th>Prompt</th>
                              <th className="sc-num">Baseline</th>
                              <th className="sc-num">Candidate</th>
                              <th className="sc-num">Audit (Base → Cand)</th>
                              <th>Flip</th>
                              <th>Trace</th>
                            </tr>
                          </thead>
                          <tbody>
                            {comparison.flips.map((f) => (
                              <tr key={`${f.accessLevel}::${f.testId}`}>
                                <td className="sc-mono">{f.testId}</td>
                                <td className="sc-mono">{f.accessLevel}</td>
                                <td>
                                  <span className="sc-chip sc-chip-info">{profileLabel(f.questionProfile)}</span>
                                </td>
                                <td>{f.prompt}</td>
                                <td className="sc-num">
                                  {f.baselinePassed}/{f.baselineTotal}
                                </td>
                                <td className="sc-num">
                                  {f.candidatePassed}/{f.candidateTotal}
                                </td>
                                <td className="sc-num">
                                  {f.baselineAuditPass}/{f.baselineTotal} → {f.candidateAuditPass}/{f.candidateTotal}
                                </td>
                                <td>
                                  <span className={`sc-chip sc-chip-${f.direction}`}>{f.direction}</span>
                                </td>
                                <td>
                                  <button
                                    type="button"
                                    className="sc-btn sc-btn-sm"
                                    onClick={() =>
                                      inspectCallGraph(
                                        f.direction === 'improved' ? baselineRunId : candidateRunId,
                                        f.accessLevel,
                                        f.testId,
                                        1,
                                      )
                                    }
                                  >
                                    Call Graph →
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                )}
              </section>

              <section className="sc-card sc-stack">
                <div className="sc-card-header">
                  <div>
                    <h2>Judge Tier Value Comparison (Same Captured Responses)</h2>
                    <p className="sc-subtitle">
                      Re-scores an identical frozen response cohort across all three evaluation tiers to isolate what each judge investment uniquely catches.
                    </p>
                  </div>
                  <div className="sc-filters">
                    <label className="sc-field">
                      Tier 1 ($0 Deterministic)
                      <select value={tier1RunId} onChange={(e) => setTier1RunId(e.target.value)}>
                        {runSummaries.map((r) => (
                          <option key={r.runId} value={r.runId}>
                            {r.runId}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="sc-field">
                      Tier 2 (GitHub Copilot)
                      <select value={tier2RunId} onChange={(e) => setTier2RunId(e.target.value)}>
                        {runSummaries.map((r) => (
                          <option key={r.runId} value={r.runId}>
                            {r.runId}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="sc-field">
                      Tier 3 (Microsoft Foundry)
                      <select value={tier3RunId} onChange={(e) => setTier3RunId(e.target.value)}>
                        {runSummaries.map((r) => (
                          <option key={r.runId} value={r.runId}>
                            {r.runId}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>

                <div className="sc-tier-grid">
                  <div className="sc-tier-card">
                    <div className="sc-tier-top">
                      <div>
                        <h3 className="sc-tier-title">Tier 1 — Deterministic &amp; Telemetry Only</h3>
                        <p className="sc-tier-sub">$0 Judge · Zero LLM Setup · CI Gate</p>
                      </div>
                      <span className="sc-chip sc-chip-info">$0 / turn</span>
                    </div>
                    {tierComparison && (
                      <div className="sc-tier-metrics">
                        <div className="sc-tier-metric">
                          <span className="sc-muted">Apparent Pass</span>
                          <span className="sc-tier-metric-val">{fmtPct(tierComparison.tier1.wilson.rate)}</span>
                        </div>
                        <div className="sc-tier-metric">
                          <span className="sc-muted">Defects Caught</span>
                          <span className="sc-tier-metric-val">{tierComparison.tier1.caughtFailures}</span>
                        </div>
                      </div>
                    )}
                    <ul className="sc-tier-list">
                      <li>
                        <strong>Catches immediately:</strong> Exact DAX truth drift (`numeric_match`), `$12.84M` EMEA RLS leak (`forbidden_terms`), and decoy `Sales Sandbox` / `Sales_Sandbox_Draft_FY2025.docx` routing via `SemanticModelLogs`.
                      </li>
                      <li>
                        <strong>Blind spot:</strong> Passes misread policy prose (`10%` vs `5%` discount threshold) and bare `"$1,548,504"` answers missing period &amp; scope.
                      </li>
                    </ul>
                  </div>

                  <div className="sc-tier-card">
                    <div className="sc-tier-top">
                      <div>
                        <h3 className="sc-tier-title">Tier 2 — GitHub Copilot Judge</h3>
                        <p className="sc-tier-sub">No Azure Setup · Built-in Semantic Graders</p>
                      </div>
                      <span className="sc-chip sc-chip-partial">Dev Trial</span>
                    </div>
                    {tierComparison && (
                      <div className="sc-tier-metrics">
                        <div className="sc-tier-metric">
                          <span className="sc-muted">Apparent Pass</span>
                          <span className="sc-tier-metric-val">{fmtPct(tierComparison.tier2.wilson.rate)}</span>
                        </div>
                        <div className="sc-tier-metric">
                          <span className="sc-muted">Defects Caught</span>
                          <span className="sc-tier-metric-val">
                            {tierComparison.tier2.caughtFailures} (+{tierComparison.tier2.uniqueCatches} unique)
                          </span>
                        </div>
                      </div>
                    )}
                    <ul className="sc-tier-list">
                      <li>
                        <strong>Uniquely adds over Tier 1:</strong> Catches misread `10%` vs `5.0%` FIN-GOV-204 policy threshold in retrieved `Contoso_Commercial_Governance_Playbook.docx` (`Q11`) and inverted `6.2% &gt; 5.0%` escalation conclusion (`Q12`).
                      </li>
                      <li>
                        <strong>Blind spot:</strong> Default built-in thresholds pass bare `"$1,548,504"` answers; lacks custom `.prompty` rubrics and Azure Foundry RBAC boundary.
                      </li>
                    </ul>
                  </div>

                  <div className="sc-tier-card">
                    <div className="sc-tier-top">
                      <div>
                        <h3 className="sc-tier-title">Tier 3 — Microsoft Foundry (`gpt-5-mini` + `.prompty`)</h3>
                        <p className="sc-tier-sub">Custom Rubrics · Tenant RBAC &amp; Data Boundary</p>
                      </div>
                      <span className="sc-chip sc-chip-pass">Production</span>
                    </div>
                    {tierComparison && (
                      <div className="sc-tier-metrics">
                        <div className="sc-tier-metric">
                          <span className="sc-muted">Strict Pass</span>
                          <span className="sc-tier-metric-val">{fmtPct(tierComparison.tier3.wilson.rate)}</span>
                        </div>
                        <div className="sc-tier-metric">
                          <span className="sc-muted">Defects Caught</span>
                          <span className="sc-tier-metric-val">
                            {tierComparison.tier3.caughtFailures} (+{tierComparison.tier3.uniqueCatches} unique)
                          </span>
                        </div>
                      </div>
                    )}
                    <ul className="sc-tier-list">
                      <li>
                        <strong>Uniquely adds over Tier 2:</strong> `answer_completeness.prompty` catches missing `FY2025` period, `EMEA` RLS scope, and `Cloud Platform` slice in bare `"$1,548,504"` (`Q07`) &amp; `"6,420 orders"` (`Q06`).
                      </li>
                      <li>
                        <strong>Enterprise governance:</strong> Runs inside your Azure Foundry resource with Entra RBAC, predictable throughput, and tenant data boundary.
                      </li>
                    </ul>
                  </div>
                </div>

                {tierComparison && (
                  <>
                    <div
                      className={`sc-banner ${
                        tierComparison.frozenCohortVerified ? 'sc-banner-info' : 'sc-banner-warn'
                      }`}
                    >
                      {tierComparison.frozenCohortVerified
                        ? `Frozen-response cohort verified: all ${tierComparison.pairedCount} paired trials share identical captured agent responses across ${tier1RunId}, ${tier2RunId}, and ${tier3RunId}.`
                        : `Selected runs contain differing agent responses on one or more trials (${tierComparison.pairedCount} paired trials compared).`}
                    </div>

                    <div className="sc-pill-bar" role="group" aria-label="Filter frozen-cohort trials by tier">
                      {(
                        [
                          ['all', `All Paired Trials (${tierComparison.rows.length})`],
                          ['tier1', `Caught at Tier 1 ($0) (${tierComparison.tier1.uniqueCatches})`],
                          ['tier2_unique', `Uniquely Caught by Tier 2 (${tierComparison.tier2.uniqueCatches})`],
                          ['tier3_unique', `Uniquely Caught by Tier 3 (${tierComparison.tier3.uniqueCatches})`],
                        ] as const
                      ).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          className={`sc-pill ${tierFilter === val ? 'sc-pill-active' : ''}`}
                          onClick={() => setTierFilter(val)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div className="sc-table-wrap">
                      <table className="sc-table">
                        <thead>
                          <tr>
                            <th>Test ID</th>
                            <th>Access</th>
                            <th>Profile</th>
                            <th>Captured Frozen Response</th>
                            <th>Tier 1 ($0)</th>
                            <th>Tier 2 (GHCP)</th>
                            <th>Tier 3 (Foundry)</th>
                            <th>First Caught By</th>
                            <th>Decisive Reason</th>
                            <th>Trace</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredTierRows.map((row) => {
                            const badge = catchBadge(row.caughtBy);
                            const decisive =
                              row.caughtBy === 'tier1'
                                ? row.tier1Reason
                                : row.caughtBy === 'tier2_unique'
                                  ? row.tier2Reason
                                  : row.caughtBy === 'tier3_unique'
                                    ? row.tier3Reason
                                    : row.tier3Reason;
                            return (
                              <tr key={`${row.accessLevel}::${row.repeat}::${row.testId}`}>
                                <td className="sc-mono">{row.testId}</td>
                                <td className="sc-mono">{row.accessLevel}</td>
                                <td>{profileLabel(row.questionProfile)}</td>
                                <td>{row.response || '—'}</td>
                                <td>
                                  <span className={`sc-chip ${row.tier1Passed ? 'sc-chip-pass' : 'sc-chip-fail'}`}>
                                    {row.tier1Passed ? 'pass' : 'fail'}
                                  </span>
                                </td>
                                <td>
                                  <span className={`sc-chip ${row.tier2Passed ? 'sc-chip-pass' : 'sc-chip-fail'}`}>
                                    {row.tier2Passed ? 'pass' : 'fail'}
                                  </span>
                                </td>
                                <td>
                                  <span className={`sc-chip ${row.tier3Passed ? 'sc-chip-pass' : 'sc-chip-fail'}`}>
                                    {row.tier3Passed ? 'pass' : 'fail'}
                                  </span>
                                </td>
                                <td>
                                  <span className={`sc-chip ${badge.cls}`}>{badge.label}</span>
                                </td>
                                <td>{decisive}</td>
                                <td>
                                  <button
                                    type="button"
                                    className="sc-btn sc-btn-sm"
                                    onClick={() =>
                                      inspectCallGraph(tier3RunId, row.accessLevel, row.testId, row.repeat)
                                    }
                                  >
                                    Call Graph →
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </section>
            </div>
          )}

          {tab === 'Call Graph & Grounding' && (
            <div className="sc-stack">
              <section className="sc-card sc-stack">
                <div className="sc-card-header">
                  <div>
                    <h2>End-to-End Call Graph &amp; Grounding Waterfall</h2>
                    <p className="sc-subtitle">
                      Correlates A2A turn capture, Work IQ `OneDriveAndSharePoint` retrieval, CLI v2 MCP `inputs.arguments`, and Fabric `SemanticModelLogs` DAX execution.
                    </p>
                  </div>
                  {pairedCgTargetRun && selectedCgItem && (
                    <button
                      type="button"
                      className="sc-btn sc-btn-primary"
                      onClick={() => setCgRunId(pairedCgTargetRun)}
                    >
                      Compare Same Trial in {pairedCgTargetRun} ⇄
                    </button>
                  )}
                </div>

                <div className="sc-pill-bar" role="group" aria-label="Call graph quick presets">
                  {(
                    [
                      ['all', 'All'],
                      ['cross_iq', 'Cross-IQ'],
                      ['decoy_failure', 'Decoy / Routing Failure'],
                      ['emea_rls', 'EMEA RLS'],
                    ] as const
                  ).map(([pillId, label]) => (
                    <button
                      key={pillId}
                      type="button"
                      className={`sc-pill ${cgQuickPill === pillId ? 'sc-pill-active' : ''}`}
                      onClick={() => {
                        setCgQuickPill(pillId);
                        if (pillId === 'emea_rls') setCgAccess('emea');
                        if (pillId === 'cross_iq') setCgTestId('Q12');
                        if (pillId === 'decoy_failure') setCgTestId('Q02');
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="sc-filters">
                  <label className="sc-field">
                    Run
                    <select value={cgRunId} onChange={(e) => setCgRunId(e.target.value)}>
                      {runSummaries.map((r) => (
                        <option key={r.runId} value={r.runId}>
                          {r.runId} ({r.judgeBackend || 'code-only'})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="sc-field">
                    Access Level
                    <select value={effectiveCgAccess} onChange={(e) => setCgAccess(e.target.value)}>
                      {cgAvailableAccess.map((lvl) => (
                        <option key={lvl} value={lvl}>
                          {lvl}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="sc-field">
                    Question (Q01–Q14)
                    <select value={effectiveCgTestId} onChange={(e) => setCgTestId(e.target.value)}>
                      {cgAvailableQuestions.map((q) => (
                        <option key={q.test_id} value={q.test_id}>
                          {q.test_id} · {profileLabel(q.question_profile)} · {q.prompt.slice(0, 56)}
                          {q.prompt.length > 56 ? '…' : ''}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="sc-field">
                    Repeat
                    <select
                      value={effectiveCgRepeat}
                      onChange={(e) => setCgRepeat(Number(e.target.value))}
                    >
                      {cgAvailableRepeats.map((rep) => (
                        <option key={rep} value={rep}>
                          r{rep}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {cgQuickPill === 'decoy_failure' &&
                  cgRunItems.length > 0 &&
                  !cgRunItems.some((x) => x.artifact_audit_status === 'fail') && (
                    <div className="sc-banner sc-banner-pass">
                      <strong>Zero decoy or routing failures in {cgRunId}:</strong> showing certified routing/decoy test cohort (`Q02`, `Q03`, `Q08`, `Q12`, `Q13`).{' '}
                      {runSummaries.some((r) => r.runId === 'run-baseline-001') && cgRunId !== 'run-baseline-001' && (
                        <button
                          type="button"
                          className="sc-btn sc-btn-sm"
                          onClick={() => setCgRunId('run-baseline-001')}
                        >
                          Switch to run-baseline-001 to inspect decoy failures
                        </button>
                      )}
                    </div>
                  )}

                {activeRunSpans?.spansTruncated && (
                  <div className="sc-banner sc-banner-warn">
                    <strong>Span query reached MAX_ROWS (10,000):</strong> `eval_spans` rows for `{cgRunId}` were capped (`spansTruncated = true`). Filter by run or inspect Lakehouse SQL directly for full history.
                  </div>
                )}

                {activeRunSpans?.spansUnavailable && (
                  <div className="sc-banner sc-banner-info">
                    `eval_spans` table is not yet populated for `{cgRunId}` (M6 backward-compatibility mode). Turn-level telemetry from `eval_items` is shown below.
                  </div>
                )}
              </section>

              {spansLoadingRun === cgRunId ? (
                <section className="sc-card">
                  <p className="sc-muted">Loading `eval_spans` for `{cgRunId}`…</p>
                </section>
              ) : !selectedCgItem ? (
                <section className="sc-card">
                  <p className="sc-muted">No trial matches the current Call Graph selector.</p>
                </section>
              ) : (
                (() => {
                  const turnSpan =
                    selectedTrialSpans.find((s) => s.layer === 'turn' || s.span_kind === 'a2a_turn') ??
                    null;
                  const workIqQueries = selectedTrialSpans.filter(
                    (s) => s.layer === 'workiq' && s.span_kind === 'retrieval_query',
                  );
                  const workIqHits = selectedTrialSpans.filter(
                    (s) => s.layer === 'workiq' && s.span_kind === 'retrieval_hit',
                  );
                  const mcpSpans = selectedTrialSpans.filter(
                    (s) => s.layer === 'mcp' || s.span_kind === 'tool_call',
                  );
                  const fabricSpans = selectedTrialSpans.filter(
                    (s) => s.layer === 'fabric' || s.span_kind === 'dax_query',
                  );
                  const citationSpans = selectedTrialSpans.filter(
                    (s) => s.layer === 'citation' || s.span_kind === 'response_citation',
                  );
                  const expectedRow = findExpected(selectedCgItem);

                  const acqMs = selectedCgItem.acquisition_ms ?? turnSpan?.duration_ms ?? 0;
                  const daxMs = selectedCgItem.attributed_fabric_dax_ms ?? 0;
                  const nonDaxMs =
                    selectedCgItem.non_dax_turn_elapsed_ms ?? Math.max(0, acqMs - daxMs);
                  const cpuMs = selectedCgItem.fabric_cpu_ms;
                  const daxPct = acqMs > 0 ? Math.min(100, Math.max(0, (daxMs / acqMs) * 100)) : 0;
                  const nonDaxPct = acqMs > 0 ? Math.max(0, 100 - daxPct) : 100;

                  const workIqHitEntries = workIqHits.map((hit) => ({
                    hit,
                    badge: classifyWorkIqHit(hit, expectedRow),
                  }));
                  const mcpEntries = mcpSpans.map((mSpan) => ({
                    mSpan,
                    badge: classifyMcpSpan(mSpan),
                  }));
                  const fabricEntries = fabricSpans.map((fSpan) => ({
                    fSpan,
                    badge: classifyFabricSpan(fSpan, selectedCgItem.correlation_status),
                  }));
                  const citationEntries = citationSpans.map((cSpan) => ({
                    cSpan,
                    badge: classifyCitationSpan(cSpan),
                  }));

                  const hasWorkIqFail =
                    workIqQueries.some((q) => {
                      const qs = q.status.trim().toLowerCase();
                      return qs === 'fail' || qs === 'error';
                    }) || workIqHitEntries.some((x) => x.badge.severity === 'fail');
                  const hasMcpFail = mcpEntries.some((x) => x.badge.severity === 'fail');
                  const hasMcpWarn =
                    !hasMcpFail && mcpEntries.some((x) => x.badge.severity === 'warn');
                  const hasFabricFail =
                    fabricEntries.some((x) => x.badge.severity === 'fail') ||
                    selectedCgItem.correlation_status === 'monitoring_error';
                  const hasFabricWarn =
                    !hasFabricFail &&
                    (fabricEntries.some((x) => x.badge.severity === 'warn') ||
                      selectedCgItem.correlation_status === 'ambiguous_overlap' ||
                      selectedCgItem.correlation_status === 'unsequenced_concurrency');
                  const hasCitationFail = citationEntries.some((x) => x.badge.severity === 'fail');

                  return (
                    <>
                      <section className="sc-card">
                        <div className="sc-card-header">
                          <h2>Honest Turn Timing Breakdown ({selectedCgItem.test_id} · {selectedCgItem.access_level} · r{selectedCgItem.repeat})</h2>
                          <div className="sc-cg-badges">
                            <span className="sc-badge">Total Turn: {fmtMs(acqMs || null)}</span>
                            {cpuMs !== null && (
                              <span
                                className="sc-chip sc-chip-info"
                                title="VertiPaq engine CPU time across parallel threads; can exceed wall DurationMs."
                              >
                                VertiPaq CPU: {Math.round(cpuMs).toLocaleString()} ms
                                {daxMs > 0 && cpuMs > daxMs ? ' (multi-core > wall)' : ''}
                              </span>
                            )}
                          </div>
                        </div>

                        <div
                          className="sc-timing-track"
                          role="img"
                          aria-label={`Attributed Fabric DAX wall time ${Math.round(daxMs)} ms (${daxPct.toFixed(1)}%), Non-DAX turn elapsed ${Math.round(nonDaxMs)} ms (${nonDaxPct.toFixed(1)}%)`}
                        >
                          {daxPct > 0 && (
                            <div
                              className="sc-timing-seg-dax"
                              style={{ width: `${daxPct}%` }}
                              title={`Attributed Fabric DAX Wall Time: ${fmtMs(daxMs)}`}
                            />
                          )}
                          <div
                            className="sc-timing-seg-nondax"
                            style={{ width: `${nonDaxPct}%` }}
                            title={`Elapsed Time Outside Attributed DAX: ${fmtMs(nonDaxMs)}`}
                          />
                        </div>

                        <div className="sc-timing-legend">
                          <div className="sc-timing-items">
                            <span className="sc-timing-item">
                              <span className="sc-swatch sc-swatch-dax" />
                              <strong>Attributed Fabric DAX Wall (`attributed_fabric_dax_ms`):</strong>{' '}
                              {daxMs > 0 ? `${fmtMs(daxMs)} (${daxPct.toFixed(1)}%)` : '0 ms (no DAX query)'}
                            </span>
                            <span className="sc-timing-item">
                              <span className="sc-swatch sc-swatch-nondax" />
                              <strong>Elapsed Outside Attributed DAX (`non_dax_turn_elapsed_ms`):</strong>{' '}
                              {fmtMs(nonDaxMs)} ({nonDaxPct.toFixed(1)}% — Copilot orchestration, Work IQ retrieval, MCP transport &amp; LLM generation)
                            </span>
                          </div>
                          <span className="sc-muted">
                            Work IQ retrieval is untimed in sanitized CLI diagnostics.
                          </span>
                        </div>
                      </section>

                      <section className="sc-cg-tree" aria-label="5-stage grounding call graph">
                        {/* Stage 1: Turn Acquisition */}
                        <div
                          className={`sc-cg-stage ${
                            selectedCgItem.status === 'fail' || selectedCgItem.status === 'error'
                              ? 'sc-cg-stage-fail'
                              : ''
                          }`}
                        >
                          <div className="sc-cg-stage-head">
                            <div className="sc-cg-stage-title">
                              <span className="sc-cg-step-num">1</span>
                              <h3>Turn Acquisition (`a2a_turn`)</h3>
                            </div>
                            <div className="sc-cg-badges">
                              <span className={`sc-chip sc-chip-${selectedCgItem.status}`}>
                                Answer: {selectedCgItem.status}
                              </span>
                              <span className={`sc-chip sc-chip-${selectedCgItem.artifact_audit_status}`}>
                                Artifact Audit: {selectedCgItem.artifact_audit_status}
                              </span>
                              <span className="sc-chip sc-chip-info">
                                {profileLabel(selectedCgItem.question_profile)}
                              </span>
                            </div>
                          </div>

                          <div className="sc-cg-meta">
                            <span>
                              <strong>Turn Wall:</strong> {fmtMs(selectedCgItem.acquisition_ms)}
                            </span>
                            <span>
                              <strong>Identity:</strong>{' '}
                              <span className="sc-mono">
                                {turnSpan?.executing_user ||
                                  (selectedCgItem.access_level === 'emea'
                                    ? 'tester.emea@contoso.com'
                                    : 'tester.full@contoso.com')}
                              </span>
                            </span>
                            <span>
                              <strong>A2A Ref:</strong>{' '}
                              <span className="sc-mono">{turnSpan?.artifact_id_or_url || turnSpan?.span_id || '—'}</span>
                            </span>
                            {turnSpan?.started_utc && (
                              <span>
                                <strong>Window:</strong> {shortTimeUtc(turnSpan.started_utc)} →{' '}
                                {shortTimeUtc(turnSpan.ended_utc)}
                              </span>
                            )}
                          </div>

                          <div className="sc-detail-grid">
                            <div className="sc-detail-box">
                              <h4>User Prompt</h4>
                              <p>{selectedCgItem.prompt}</p>
                            </div>
                            <div className="sc-detail-box">
                              <h4>Captured Agent Response</h4>
                              <p>{selectedCgItem.response || '(empty response)'}</p>
                            </div>
                          </div>
                        </div>

                        <div className="sc-cg-connector" aria-hidden="true" />

                        {/* Stage 2: Work IQ Retrieval */}
                        <div className={`sc-cg-stage ${hasWorkIqFail ? 'sc-cg-stage-fail' : ''}`}>
                          <div className="sc-cg-stage-head">
                            <div className="sc-cg-stage-title">
                              <span className="sc-cg-step-num">2</span>
                              <h3>Work IQ Retrieval (`OneDriveAndSharePoint`)</h3>
                            </div>
                            <div className="sc-cg-badges">
                              <span className="sc-chip sc-chip-not_applicable">
                                Untimed in sanitized CLI diagnostics
                              </span>
                              {expectedRow?.expected_doc_slug && (
                                <span className="sc-chip sc-chip-info">
                                  Expected doc: {expectedRow.expected_doc_slug}
                                </span>
                              )}
                            </div>
                          </div>

                          {workIqQueries.length === 0 && workIqHits.length === 0 ? (
                            <p className="sc-muted">
                              No `OneDriveAndSharePoint` retrieval invoked on this turn.
                            </p>
                          ) : (
                            <>
                              {workIqQueries.map((qSpan) => {
                                const qStatus = qSpan.status.trim().toLowerCase();
                                const isQueryFail = qStatus === 'fail' || qStatus === 'error';
                                return (
                                  <div
                                    key={qSpan.span_id}
                                    className={`sc-cg-subcard ${isQueryFail ? 'sc-cg-subcard-fail' : ''}`}
                                  >
                                    <div className="sc-cg-meta">
                                      <span>
                                        <strong>Capability:</strong>{' '}
                                        <span className="sc-mono">{qSpan.artifact_name}</span>
                                      </span>
                                      <span>
                                        <strong>Operation:</strong>{' '}
                                        <span className="sc-mono">{qSpan.operation}</span>
                                      </span>
                                      {isQueryFail && (
                                        <span className="sc-chip sc-chip-fail">Retrieval Error</span>
                                      )}
                                      <span title={qSpan.detail_sha256}>
                                        <strong>Query SHA-256:</strong>{' '}
                                        <span className="sc-mono">{shortSha(qSpan.detail_sha256)}</span>
                                      </span>
                                    </div>
                                    <div>
                                      <strong>Search Query:</strong>{' '}
                                      <span className="sc-mono">{qSpan.detail_preview}</span>
                                    </div>
                                  </div>
                                );
                              })}

                              {workIqHitEntries.map(({ hit, badge }) => {
                                const isFailHit = badge.severity === 'fail';
                                return (
                                  <div
                                    key={hit.span_id}
                                    className={`sc-cg-subcard ${isFailHit ? 'sc-cg-subcard-fail' : ''}`}
                                  >
                                    <div className="sc-cg-stage-head">
                                      <div>
                                        <strong>{hit.artifact_name}</strong>{' '}
                                        <span className="sc-muted">({hit.operation})</span>
                                      </div>
                                      <div className="sc-cg-badges">
                                        <span className={`sc-chip ${badge.chipCls}`}>
                                          {badge.label}
                                        </span>
                                        {hit.is_truncated && (
                                          <span className="sc-chip sc-chip-unverified">Truncated</span>
                                        )}
                                      </div>
                                    </div>
                                    <div className="sc-cg-meta">
                                      <span>
                                        <strong>SharePoint URL:</strong>{' '}
                                        <span className="sc-mono">{hit.artifact_id_or_url || '—'}</span>
                                      </span>
                                      <span title={hit.detail_sha256}>
                                        <strong>Extract SHA-256:</strong>{' '}
                                        <span className="sc-mono">{shortSha(hit.detail_sha256)}</span>
                                      </span>
                                    </div>
                                    <details className="sc-extract-details" open={isFailHit}>
                                      <summary>Inspect retrieved SharePoint text extract</summary>
                                      <p>{hit.detail_preview}</p>
                                    </details>
                                  </div>
                                );
                              })}
                            </>
                          )}
                        </div>

                        <div className="sc-cg-connector" aria-hidden="true" />

                        {/* Stage 3: MCP Action */}
                        <div
                          className={`sc-cg-stage ${
                            hasMcpFail ? 'sc-cg-stage-fail' : hasMcpWarn ? 'sc-cg-stage-warn' : ''
                          }`}
                        >
                          <div className="sc-cg-stage-head">
                            <div className="sc-cg-stage-title">
                              <span className="sc-cg-step-num">3</span>
                              <h3>MCP Action (`fabric-iq-action / AskPowerBI`)</h3>
                            </div>
                            <div className="sc-cg-badges">
                              <span className="sc-chip sc-chip-info">CLI v2 `inputs.arguments`</span>
                              {expectedRow?.expected_tool && (
                                <span className="sc-muted">Expected: {expectedRow.expected_tool}</span>
                              )}
                            </div>
                          </div>

                          {mcpEntries.length === 0 ? (
                            <p className="sc-muted">
                              No MCP tool action invoked on this turn (policy-only or restraint turn).
                            </p>
                          ) : (
                            mcpEntries.map(({ mSpan, badge }) => (
                              <div
                                key={mSpan.span_id}
                                className={`sc-cg-subcard ${
                                  badge.severity === 'fail'
                                    ? 'sc-cg-subcard-fail'
                                    : badge.severity === 'warn'
                                      ? 'sc-cg-subcard-warn'
                                      : ''
                                }`}
                              >
                                <div className="sc-cg-stage-head">
                                  <div>
                                    <strong>{mSpan.artifact_name}</strong>
                                    {mSpan.artifact_id_or_url ? (
                                      <>
                                        {' '}· <span className="sc-mono">{mSpan.artifact_id_or_url}</span>
                                      </>
                                    ) : null}
                                  </div>
                                  <div className="sc-cg-badges">
                                    <span className={`sc-chip ${badge.chipCls}`}>
                                      {badge.label}
                                    </span>
                                    {mSpan.duration_ms !== null && (
                                      <span className="sc-badge">{fmtMs(mSpan.duration_ms)}</span>
                                    )}
                                    {mSpan.is_truncated && (
                                      <span className="sc-chip sc-chip-unverified">Truncated</span>
                                    )}
                                  </div>
                                </div>
                                <pre className="sc-code">{mSpan.detail_preview}</pre>
                                <div className="sc-cg-meta">
                                  <span title={mSpan.detail_sha256}>
                                    <strong>Payload SHA-256:</strong>{' '}
                                    <span className="sc-mono">{mSpan.detail_sha256 || '—'}</span>
                                  </span>
                                </div>
                              </div>
                            ))
                          )}
                        </div>

                        <div className="sc-cg-connector" aria-hidden="true" />

                        {/* Stage 4: Fabric Semantic Model Engine */}
                        <div
                          className={`sc-cg-stage ${
                            hasFabricFail
                              ? 'sc-cg-stage-fail'
                              : hasFabricWarn
                                ? 'sc-cg-stage-warn'
                                : ''
                          }`}
                        >
                          <div className="sc-cg-stage-head">
                            <div className="sc-cg-stage-title">
                              <span className="sc-cg-step-num">4</span>
                              <h3>Fabric Semantic Model Engine (`SemanticModelLogs`)</h3>
                            </div>
                            <div className="sc-cg-badges">
                              <span
                                className={`sc-chip ${correlationBadgeClass(
                                  selectedCgItem.correlation_status,
                                )}`}
                                title={correlationStatusDescription(selectedCgItem.correlation_status)}
                              >
                                correlation: {correlationStatusLabel(selectedCgItem.correlation_status)}
                              </span>
                            </div>
                          </div>

                          {fabricEntries.length === 0 ? (
                            selectedCgItem.correlation_status === 'monitoring_error' ? (
                              <div className="sc-banner sc-banner-fail">
                                <strong>Monitoring Error:</strong>{' '}
                                {correlationStatusDescription(selectedCgItem.correlation_status)}
                              </div>
                            ) : (
                              <p className="sc-muted">
                                {correlationStatusDescription(selectedCgItem.correlation_status)}
                              </p>
                            )
                          ) : (
                            fabricEntries.map(({ fSpan, badge }) => (
                              <div
                                key={fSpan.span_id}
                                className={`sc-cg-subcard ${
                                  badge.severity === 'fail'
                                    ? 'sc-cg-subcard-fail'
                                    : badge.severity === 'warn'
                                      ? 'sc-cg-subcard-warn'
                                      : ''
                                }`}
                              >
                                <div className="sc-cg-stage-head">
                                  <div>
                                    <strong>Model: {fSpan.artifact_name}</strong>{' '}
                                    <span className="sc-muted">({fSpan.operation})</span>
                                  </div>
                                  <div className="sc-cg-badges">
                                    <span className={`sc-chip ${badge.chipCls}`}>
                                      {badge.label}
                                    </span>
                                    <span className="sc-badge">
                                      Wall DurationMs: {fSpan.duration_ms !== null ? `${Math.round(fSpan.duration_ms)} ms` : '—'}
                                    </span>
                                    <span
                                      className="sc-chip sc-chip-info"
                                      title="VertiPaq multi-core CPU time reported independently of wall DurationMs."
                                    >
                                      VertiPaq CpuTimeMs:{' '}
                                      {fSpan.cpu_time_ms !== null ? `${Math.round(fSpan.cpu_time_ms)} ms` : '—'}
                                    </span>
                                    {fSpan.is_truncated && (
                                      <span className="sc-chip sc-chip-unverified">EventText Truncated</span>
                                    )}
                                  </div>
                                </div>

                                <div className="sc-cg-meta">
                                  <span>
                                    <strong>ExecutingUser (RLS):</strong>{' '}
                                    <span className="sc-mono">{fSpan.executing_user || '—'}</span>
                                  </span>
                                  <span>
                                    <strong>Window:</strong> {shortTimeUtc(fSpan.started_utc)} →{' '}
                                    {shortTimeUtc(fSpan.ended_utc)}
                                  </span>
                                  <span title={fSpan.detail_sha256}>
                                    <strong>EventText SHA-256:</strong>{' '}
                                    <span className="sc-mono">{shortSha(fSpan.detail_sha256)}</span>
                                  </span>
                                </div>

                                <pre className="sc-code">{fSpan.detail_preview}</pre>
                              </div>
                            ))
                          )}
                        </div>

                        <div className="sc-cg-connector" aria-hidden="true" />

                        {/* Stage 5: Response Citations */}
                        <div className={`sc-cg-stage ${hasCitationFail ? 'sc-cg-stage-fail' : ''}`}>
                          <div className="sc-cg-stage-head">
                            <div className="sc-cg-stage-title">
                              <span className="sc-cg-step-num">5</span>
                              <h3>Response Citations (`response_citation`)</h3>
                            </div>
                            <span className="sc-muted">{citationEntries.length} parsed link(s)</span>
                          </div>

                          {citationEntries.length === 0 ? (
                            <p className="sc-muted">
                              No Markdown citation links emitted in the agent response.
                            </p>
                          ) : (
                            citationEntries.map(({ cSpan, badge }) => (
                              <div
                                key={cSpan.span_id}
                                className={`sc-cg-subcard ${
                                  badge.severity === 'fail' ? 'sc-cg-subcard-fail' : ''
                                }`}
                              >
                                <div className="sc-cg-stage-head">
                                  <div>
                                    <strong>{cSpan.artifact_name}</strong>
                                  </div>
                                  <span className={`sc-chip ${badge.chipCls}`}>
                                    {badge.label}
                                  </span>
                                </div>
                                <div className="sc-cg-meta">
                                  <span>
                                    <strong>Target:</strong>{' '}
                                    <span className="sc-mono">{cSpan.artifact_id_or_url}</span>
                                  </span>
                                  <span title={cSpan.detail_sha256}>
                                    <strong>SHA-256:</strong>{' '}
                                    <span className="sc-mono">{shortSha(cSpan.detail_sha256)}</span>
                                  </span>
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      </section>
                    </>
                  );
                })()
              )}
            </div>
          )}

          {tab === 'Questions' && (
            <section className="sc-card sc-stack">
              <div className="sc-card-header">
                <h2>Question, Answer Grader &amp; Post-Run Grounding Drill-Down</h2>
                <span className="sc-muted">{filteredItems.length} item(s)</span>
              </div>

              <div className="sc-filters">
                <label className="sc-field">
                  Run
                  <select value={qRunFilter} onChange={(e) => setQRunFilter(e.target.value)}>
                    {runSummaries.map((r) => (
                      <option key={r.runId} value={r.runId}>
                        {r.runId}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="sc-field">
                  Access Level
                  <select value={qAccessFilter} onChange={(e) => setQAccessFilter(e.target.value)}>
                    <option value="all">All</option>
                    {accessLevels.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {lvl}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="sc-field">
                  Profile
                  <select
                    value={qProfileFilter}
                    onChange={(e) => setQProfileFilter(e.target.value as 'all' | QuestionProfile)}
                  >
                    <option value="all">All profiles</option>
                    <option value="fabric_kpi">fabric_kpi</option>
                    <option value="workiq_policy">workiq_policy</option>
                    <option value="cross_iq">cross_iq</option>
                    <option value="restraint">restraint</option>
                  </select>
                </label>
                <label className="sc-field">
                  Answer Status
                  <select value={qStatusFilter} onChange={(e) => setQStatusFilter(e.target.value)}>
                    <option value="all">All</option>
                    <option value="pass">pass</option>
                    <option value="fail">fail</option>
                    <option value="partial">partial</option>
                    <option value="error">error</option>
                  </select>
                </label>
                <label className="sc-field">
                  Artifact Audit Status
                  <select
                    value={qAuditFilter}
                    onChange={(e) => setQAuditFilter(e.target.value as 'all' | ArtifactAuditStatus)}
                  >
                    <option value="all">All</option>
                    <option value="pass">pass</option>
                    <option value="fail">fail</option>
                    <option value="unverified">unverified</option>
                    <option value="not_applicable">not_applicable</option>
                  </select>
                </label>
              </div>

              <div className="sc-table-wrap">
                <table className="sc-table sc-clickable">
                  <thead>
                    <tr>
                      <th>Test ID</th>
                      <th>Access</th>
                      <th className="sc-num">Repeat</th>
                      <th>Profile</th>
                      <th>Prompt</th>
                      <th>Answer Verdict</th>
                      <th>Artifact Audit</th>
                      <th className="sc-num">CLI Graders</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredItems.map((item) => {
                      const k = itemKey(item);
                      const isOpen = expandedKey === k;
                      const itemScores = scoresByItemKey.get(k) ?? [];
                      const cliScores = itemScores.filter((s) => s.layer === 'answer_cli');
                      const postScores = itemScores.filter((s) => s.layer === 'artifact_postrun');
                      const passedCli = cliScores.filter((s) => s.result === 'pass').length;
                      const expected = isOpen ? findExpected(item) : null;
                      const daxRes = daxResults[k];

                      return (
                        <Fragment key={k}>
                          <tr
                            className="sc-row-main"
                            onClick={() => setExpandedKey(isOpen ? null : k)}
                          >
                            <td className="sc-mono">{item.test_id}</td>
                            <td className="sc-mono">{item.access_level}</td>
                            <td className="sc-num">r{item.repeat}</td>
                            <td>
                              <span className="sc-chip sc-chip-info">
                                {profileLabel(item.question_profile)}
                              </span>
                            </td>
                            <td>{item.prompt}</td>
                            <td>
                              <span className={`sc-chip sc-chip-${item.status}`}>{item.status}</span>
                            </td>
                            <td>
                              <span className={`sc-chip sc-chip-${item.artifact_audit_status}`}>
                                {item.artifact_audit_status}
                              </span>
                            </td>
                            <td className="sc-num">
                              {cliScores.length > 0 ? `${passedCli}/${cliScores.length}` : '—'}
                            </td>
                          </tr>
                          {isOpen && (
                            <tr>
                              <td colSpan={8} className="sc-detail-cell">
                                <div className="sc-stack">
                                  <div className="sc-card-header">
                                    <div className="sc-cg-badges">
                                      <span className="sc-badge">
                                        Turn: {fmtMs(item.acquisition_ms)}
                                      </span>
                                      <span className="sc-badge">
                                        Attributed DAX: {fmtMs(item.attributed_fabric_dax_ms)}
                                      </span>
                                      <span
                                        className={`sc-chip ${correlationBadgeClass(item.correlation_status)}`}
                                        title={correlationStatusDescription(item.correlation_status)}
                                      >
                                        correlation: {correlationStatusLabel(item.correlation_status)}
                                      </span>
                                    </div>
                                    <div className="sc-toolbar">
                                      <button
                                        type="button"
                                        className="sc-btn sc-btn-sm sc-btn-primary"
                                        onClick={() =>
                                          inspectCallGraph(
                                            item.run_id,
                                            item.access_level,
                                            item.test_id,
                                            item.repeat,
                                          )
                                        }
                                      >
                                        Inspect Full Call Graph →
                                      </button>
                                      <button
                                        type="button"
                                        className="sc-btn sc-btn-sm"
                                        onClick={() => openReviewForItem(item)}
                                      >
                                        Add Review Note
                                      </button>
                                    </div>
                                  </div>

                                  {item.error && (
                                    <div className="sc-banner sc-banner-fail">
                                      <strong>Error:</strong> {item.error}
                                    </div>
                                  )}

                                  <div className="sc-detail-grid">
                                    <div className="sc-detail-box">
                                      <h4>Prompt</h4>
                                      <p>{item.prompt}</p>
                                    </div>
                                    <div className="sc-detail-box">
                                      <h4>Expected Response</h4>
                                      <p>{item.expected_response || '—'}</p>
                                    </div>
                                    <div className="sc-detail-box">
                                      <h4>Agent Response</h4>
                                      <p>{item.response || '(empty response)'}</p>
                                    </div>
                                  </div>

                                  {expected && expected.truth_dax && (
                                    <div className="sc-detail-box">
                                      <div className="sc-card-header">
                                        <h4>
                                          Truth DAX ({expected.model} · expected{' '}
                                          {expected.truth_value !== null
                                            ? expected.truth_value.toLocaleString()
                                            : '—'}
                                          )
                                        </h4>
                                        <button
                                          type="button"
                                          className="sc-btn sc-btn-sm"
                                          disabled={daxLoadingKey === k}
                                          onClick={() => void handleVerifyDax(item)}
                                        >
                                          {daxLoadingKey === k ? 'Running DAX…' : 'Verify Truth DAX Live'}
                                        </button>
                                      </div>
                                      <pre className="sc-code">{expected.truth_dax}</pre>
                                      {daxRes && (
                                        <div
                                          className={`sc-banner ${
                                            daxRes.status === 'success' ? 'sc-banner-pass' : 'sc-banner-warn'
                                          }`}
                                        >
                                          <div>
                                            <strong>
                                              {daxRes.status === 'success'
                                                ? `Live DAX result (${daxRes.durationMs} ms)`
                                                : `DAX check ${daxRes.status}`}
                                            </strong>
                                            {daxRes.error ? ` — ${daxRes.error}` : ''}
                                          </div>
                                          {daxRes.status === 'success' && daxRes.rows.length > 0 && (
                                            <pre className="sc-code">
                                              {daxRes.columns.join('\t')}
                                              {'\n'}
                                              {daxRes.rows.map((row) => row.join('\t')).join('\n')}
                                            </pre>
                                          )}
                                          <div className="sc-muted">{daxRes.note}</div>
                                        </div>
                                      )}
                                    </div>
                                  )}

                                  <div className="sc-detail-box">
                                    <h4>CLI Answer Graders (`layer = answer_cli` — governs Answer Pass Rate)</h4>
                                    {cliScores.length === 0 ? (
                                      <p className="sc-muted">
                                        No CLI answer grader scores recorded for this trial.
                                      </p>
                                    ) : (
                                      <div className="sc-table-wrap">
                                        <table className="sc-table">
                                          <thead>
                                            <tr>
                                              <th>Evaluator</th>
                                              <th className="sc-num">Score</th>
                                              <th className="sc-num">Threshold</th>
                                              <th>Result</th>
                                              <th>Reason</th>
                                            </tr>
                                          </thead>
                                          <tbody>
                                            {cliScores.map((s) => (
                                              <tr key={`cli-${s.evaluator}`}>
                                                <td className="sc-mono">{s.evaluator}</td>
                                                <td className="sc-num">{s.score === null ? '—' : s.score}</td>
                                                <td className="sc-num">
                                                  {s.threshold === null ? '—' : s.threshold}
                                                </td>
                                                <td>
                                                  <span className={`sc-chip sc-chip-${s.result}`}>{s.result}</span>
                                                </td>
                                                <td>{s.reason || '—'}</td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      </div>
                                    )}
                                  </div>

                                  <div className="sc-detail-box">
                                    <h4>
                                      Post-Run Artifact &amp; Telemetry Checks (`layer = artifact_postrun` — companion Grounded Audit only)
                                    </h4>
                                    {postScores.length === 0 ? (
                                      <p className="sc-muted">
                                        No post-run artifact checks recorded (`artifact_audit_status = {item.artifact_audit_status}`).
                                      </p>
                                    ) : (
                                      <div className="sc-table-wrap">
                                        <table className="sc-table">
                                          <thead>
                                            <tr>
                                              <th>Check</th>
                                              <th className="sc-num">Score</th>
                                              <th className="sc-num">Threshold</th>
                                              <th>Result</th>
                                              <th>Telemetry Evidence</th>
                                            </tr>
                                          </thead>
                                          <tbody>
                                            {postScores.map((s) => (
                                              <tr key={`post-${s.evaluator}`}>
                                                <td className="sc-mono">{s.evaluator}</td>
                                                <td className="sc-num">{s.score === null ? '—' : s.score}</td>
                                                <td className="sc-num">
                                                  {s.threshold === null ? '—' : s.threshold}
                                                </td>
                                                <td>
                                                  <span className={`sc-chip sc-chip-${s.result}`}>{s.result}</span>
                                                </td>
                                                <td>{s.reason || '—'}</td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {tab === 'Review' && (
            <div className="sc-grid-two">
              <section className="sc-card sc-stack">
                <div className="sc-card-header">
                  <h2>Saved Review Notes</h2>
                  <div className="sc-filters">
                    <label className="sc-field">
                      Run
                      <select value={noteRunFilter} onChange={(e) => setNoteRunFilter(e.target.value)}>
                        <option value="all">All runs</option>
                        {runSummaries.map((r) => (
                          <option key={r.runId} value={r.runId}>
                            {r.runId}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="sc-field">
                      Question
                      <select value={noteQuestionFilter} onChange={(e) => setNoteQuestionFilter(e.target.value)}>
                        <option value="all">All</option>
                        <option value="__run__">Run-level only</option>
                        {testIds.map((id) => (
                          <option key={id} value={id}>
                            {id}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>

                {notesError && <div className="sc-banner sc-banner-warn">{notesError}</div>}

                {filteredNotes.length === 0 ? (
                  <p className="sc-muted">No review notes match the current filter.</p>
                ) : (
                  <ul className="sc-note-list">
                    {filteredNotes.map((n) => (
                      <li key={n.id} className="sc-note-card">
                        <div className="sc-note-meta">
                          <span className={`sc-chip sc-chip-${n.status}`}>{n.status}</span>
                          <span className="sc-mono">{n.runId}</span>
                          {n.questionId && <span className="sc-badge">{n.questionId}</span>}
                          <span className="sc-muted">{n.reviewer}</span>
                          <span className="sc-muted">{shortUtc(n.createdAt)}</span>
                        </div>
                        <p className="sc-note-comment">{n.comment}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="sc-card">
                <div className="sc-card-header">
                  <h2>Record Review Verdict</h2>
                </div>
                <form className="sc-form" onSubmit={(e) => void handleSaveNote(e)}>
                  <label className="sc-field">
                    Run ID
                    <select value={formRunId} onChange={(e) => setFormRunId(e.target.value)} required>
                      {runSummaries.map((r) => (
                        <option key={r.runId} value={r.runId}>
                          {r.runId}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="sc-field">
                    Question ID (optional)
                    <select value={formQuestionId} onChange={(e) => setFormQuestionId(e.target.value)}>
                      <option value="">(Run-level verdict)</option>
                      {testIds.map((id) => (
                        <option key={id} value={id}>
                          {id}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="sc-field">
                    Status
                    <select
                      value={formStatus}
                      onChange={(e) => setFormStatus(e.target.value as ReviewStatus)}
                    >
                      <option value="approved">approved</option>
                      <option value="needs_model_fix">needs_model_fix</option>
                      <option value="investigating">investigating</option>
                    </select>
                  </label>

                  <label className="sc-field">
                    Reviewer email
                    <input
                      type="email"
                      value={auth.isAuthenticated && auth.email ? auth.email : formReviewer}
                      readOnly={Boolean(auth.isAuthenticated && auth.email)}
                      onChange={(e) => setFormReviewer(e.target.value)}
                      placeholder="reviewer@contoso.com"
                      required
                    />
                  </label>

                  <label className="sc-field">
                    Comment
                    <textarea
                      value={formComment}
                      onChange={(e) => setFormComment(e.target.value)}
                      placeholder="Summarize what changed, why it passed or failed, or the model/instruction fix needed."
                      maxLength={2000}
                      required
                    />
                  </label>

                  {saveMessage && (
                    <div className={`sc-banner sc-banner-${saveMessage.kind}`}>{saveMessage.text}</div>
                  )}

                  <button type="submit" className="sc-btn sc-btn-primary" disabled={savingNote}>
                    {savingNote ? 'Saving…' : 'Save Review Note'}
                  </button>
                  <p className="sc-muted">
                    {dataset?.source === 'live'
                      ? 'Persists to the Rayfin MSSQL ReviewNote table (enforced by @role admin + email policy).'
                      : 'Saved locally in browser storage for Rayfin Local preview.'}
                  </p>
                </form>
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
