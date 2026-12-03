// Display formatting. Pure: unit-tested with node --test.

export function pct(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '–';
  return `${(value * 100).toFixed(digits)}%`;
}

export function duration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || Number.isNaN(ms)) return '–';
  if (Math.abs(ms) < 1000) return `${Math.round(ms)} ms`;
  if (Math.abs(ms) < 120000) return `${(ms / 1000).toFixed(1)} s`;
  return `${(ms / 60000).toFixed(1)} min`;
}

export function num(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '–';
  return value.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Nov 4, 14:05" in the viewer's local time. */
export function dateTime(d: Date | null | undefined): string {
  if (!d) return '–';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${hh}:${mm}`;
}

export function shortDate(d: Date | null | undefined): string {
  if (!d) return '–';
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

export function truncate(text: string | null | undefined, n: number): string {
  const t = text ?? '';
  return t.length <= n ? t : `${t.slice(0, n - 1)}…`;
}

export function backendLabel(backend: string | null | undefined): string {
  if (backend === 'fabric-native') return 'Built-in checks (fabric-native)';
  if (backend === 'foundry') return 'Azure AI Foundry evaluators';
  if (!backend) return '–';
  return backend;
}

export function targetLabel(target?: string | null): string {
  if (!target) return '–';
  switch (target) {
    case 'copilot-chat':
    case 'm365-copilot-chat-graph':
    case 'copilot-chat-api':
      return 'Microsoft 365 Copilot Chat (baseline)';
    case 'm365-agent':
    case 'wiqd':
    case 'wiqd-agent':
    case 'work-iq-agent':
      return 'M365 Declarative Agent (Work IQ / Evaluations CLI)';
    case 'm365-eval-import':
      return 'M365 Copilot Evaluations CLI (imported)';
    case 'simulated':
    case 'mock':
      return 'Simulated tenant';
    case 'transcript-import':
    case 'import':
      return 'Imported transcript';
    case 'mcp-agent':
    case 'fabric-iq-mcp-reference':
      return 'Fabric IQ MCP agent';
    case 'fabric-data-agent':
      return 'Fabric Data Agent';
    case 'm365-copilot-eval':
    case 'evaluations-cli':
      return 'M365 Copilot Evaluations CLI';
    default:
      return target;
  }
}

export function routingEvidenceLabel(tier?: string | null): string {
  if (!tier) return '–';
  switch (tier) {
    case 'engine+citations':
      return 'Engine + Citations';
    case 'engine-only':
      return 'Engine only (DAX)';
    case 'citations-only':
      return 'Citations only';
    case 'tool_call':
      return 'Verified Tool Call';
    case 'unverified':
      return 'Unverified';
    default:
      return tier;
  }
}

export function caseTypeLabel(caseType?: string | null): string {
  if (!caseType) return '–';
  switch (caseType.toLowerCase()) {
    case 'scalar':
    case 'numeric':
      return 'Scalar numeric';
    case 'ranked_list':
      return 'Ranked list';
    case 'set':
      return 'Set match';
    case 'table':
      return 'Table';
    case 'record':
      return 'Record';
    case 'direction':
      return 'Direction / trend';
    case 'abstention':
      return 'Abstention';
    case 'facts':
      return 'Grounded facts';
    default:
      return caseType;
  }
}

export function matchKindLabel(matchKind?: string | null): string {
  if (!matchKind) return '–';
  switch (matchKind.toLowerCase()) {
    case 'exact':
    case 'exact_match':
      return 'Exact match';
    case 'within_tolerance':
    case 'tolerance':
      return 'Within tolerance';
    case 'rounded':
    case 'coarse_rounding':
      return 'Coarse rounding';
    case 'normalized':
    case 'set_match':
      return 'Normalized match';
    case 'rank_match':
      return 'Rank match';
    case 'abstained':
      return 'Abstained';
    case 'mismatch':
      return 'Mismatch';
    case 'not_found':
    case 'missing':
      return 'Not found';
    default:
      return matchKind.replace(/_/g, ' ');
  }
}

const NON_SCALAR_CASE_TYPES = new Set([
  'ranked_list',
  'set',
  'table',
  'record',
  'direction',
  'abstention',
  'facts',
]);

/** Render expected answer for both scalar numeric cases and non-scalar v2 cases without falling back to '–'. */
export function formatExpected(
  ask?: { expectedValue?: number | null; caseType?: string | null } | null,
  questionRow?: { expectedValue?: number | null; expectedAnswer?: string | null; caseType?: string | null; unit?: string | null } | null,
): string {
  const caseType = (ask?.caseType ?? questionRow?.caseType ?? '').trim().toLowerCase();
  const expectedAnswer = (questionRow?.expectedAnswer ?? '').trim();
  const expectedValue = ask?.expectedValue ?? questionRow?.expectedValue ?? null;

  if (NON_SCALAR_CASE_TYPES.has(caseType)) {
    return expectedAnswer || `${caseTypeLabel(caseType)} expectation`;
  }
  if (expectedValue !== null && expectedValue !== undefined && !Number.isNaN(expectedValue)) {
    return num(expectedValue, 4);
  }
  if (expectedAnswer) return expectedAnswer;
  if (caseType) return caseTypeLabel(caseType);
  return '–';
}

export function wilsonRange(low: number | null | undefined, high: number | null | undefined, digits = 0): string {
  if (low === null || low === undefined || high === null || high === undefined) return '–';
  if (Number.isNaN(low) || Number.isNaN(high)) return '–';
  return `${pct(low, digits)}–${pct(high, digits)}`;
}

/** Drop markdown code fences around a JSON reply for display. */
export function stripFences(text: string | null | undefined): string {
  return (text ?? '').replace(/^```[a-z]*\s*$/gim, '').trim();
}
