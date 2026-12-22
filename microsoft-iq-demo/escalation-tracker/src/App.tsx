import { useCallback, useEffect, useState } from 'react';
import { client, initAuth, signIn } from './lib/rayfin';
import { QUARTER, money, signedMoney, signedPct, toRegionRow, type RegionRow } from './lib/escalation';
import { loadBikeLines, loadCategories, loadRegions } from './lib/queries';
import type { EscalationUpdate } from '../rayfin/data/schema';

type Status = EscalationUpdate['status'];
type Breakdown = { categories: Awaited<ReturnType<typeof loadCategories>>; bikeLines: Awaited<ReturnType<typeof loadBikeLines>> };

const STATUS_LABEL: Record<Status, string> = {
  not_started: 'Not started',
  drafted: 'Commentary drafted',
  submitted: 'Submitted to Finance Desk',
};

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

async function fetchUpdates(): Promise<EscalationUpdate[]> {
  const rows = await client.data.EscalationUpdate.select([
    'id', 'fiscalQuarter', 'region', 'status', 'owner', 'commentary', 'updatedBy', 'createdAt',
  ])
    .orderBy({ createdAt: 'desc' })
    .first(200)
    .execute();
  return (rows as EscalationUpdate[]).filter((u) => u.fiscalQuarter === QUARTER);
}

function currentEmail(): string | null {
  const session = client.auth.getSession();
  return session?.isAuthenticated ? (session.user?.email ?? null) : null;
}

export function App() {
  const [email, setEmail] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [regions, setRegions] = useState<RegionRow[] | null>(null);
  const [updates, setUpdates] = useState<EscalationUpdate[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = client.auth.onSessionChange(() => setEmail(currentEmail()));
    initAuth()
      .catch((err) => setError(errorText(err)))
      .finally(() => {
        setEmail(currentEmail());
        setReady(true);
      });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    setRegions(null);
    setUpdates(null);
    if (!email) return;
    let active = true;
    setError(null);
    loadRegions()
      .then((rows) => {
        if (!active) return;
        setRegions(
          rows
            .map((r) => toRegionRow(r.region, r.actual, r.priorYear))
            .sort((a, b) => Math.abs(b.variancePct ?? 0) - Math.abs(a.variancePct ?? 0)),
        );
      })
      .catch((err) => active && setError(`The model query failed: ${errorText(err)}`));
    fetchUpdates()
      .then((rows) => active && setUpdates(rows))
      .catch((err) => active && setError(`Saved updates couldn't load: ${errorText(err)}`));
    return () => {
      active = false;
    };
  }, [email]);

  const refreshUpdates = useCallback(async () => setUpdates(await fetchUpdates()), []);

  const handleSignIn = () => {
    setError(null);
    signIn()
      .then(() => setEmail(currentEmail()))
      .catch((err) => setError(errorText(err)));
  };

  const latest = (region: string) => updates?.find((u) => u.region === region);
  const escalations = regions?.filter((r) => r.escalate) ?? [];
  const planned = regions?.filter((r) => r.plan !== null) ?? [];
  const actualTotal = planned.reduce((sum, r) => sum + r.actual, 0);
  const planTotal = planned.reduce((sum, r) => sum + (r.plan ?? 0), 0);

  return (
    <main>
      <header>
        <div>
          <h1>Regional escalation tracker</h1>
          <p className="sub">Contoso · {QUARTER} (July to September 2026) · synthetic demo data</p>
        </div>
        <div className="who">{email ? `Signed in as ${email}` : null}</div>
      </header>

      <p className="source">
        Actuals are queried live from the certified Sales Analytics model with your permissions. Plan targets are
        copied from the approved FY2027 Q1 Regional Operating Plan. Rule FIN-GOV-204: more than 5% either side of
        plan needs commentary to the Regional Finance Desk within 2 business days.
      </p>

      {error && <div className="banner" role="alert">{error}</div>}

      {!ready && <p className="muted">Connecting…</p>}
      {ready && !email && (
        <button type="button" className="primary" onClick={handleSignIn}>
          Sign in with Fabric
        </button>
      )}
      {email && !regions && !error && <p className="muted">Querying the certified model…</p>}

      {regions && (
        <>
          <section className="summary" aria-label="Quarter summary">
            <Metric label="Actual, live" value={money(actualTotal)} />
            <Metric label="Plan" value={money(planTotal)} />
            <Metric
              label="Versus plan"
              value={planTotal ? signedPct((actualTotal - planTotal) / planTotal) : 'n/a'}
              note={planTotal ? signedMoney(actualTotal - planTotal) : undefined}
            />
            <Metric label="Need commentary" value={String(escalations.length)} tone={escalations.length ? 'warn' : undefined} />
          </section>
          {regions.length < 4 && (
            <p className="muted">Showing only the regions your model permissions allow.</p>
          )}

          <table>
            <thead>
              <tr>
                <th>Region</th>
                <th className="num">Actual</th>
                <th className="num">Plan</th>
                <th className="num">Vs plan</th>
                <th>Rule</th>
                <th>Tracking</th>
              </tr>
            </thead>
            <tbody>
              {regions.map((r) => (
                <tr key={r.region}>
                  <td>{r.region}</td>
                  <td className="num">{money(r.actual)}</td>
                  <td className="num">{r.plan === null ? 'n/a' : money(r.plan)}</td>
                  <td className="num">{r.variancePct === null ? 'n/a' : signedPct(r.variancePct)}</td>
                  <td>
                    <span className={r.escalate ? 'tag tag-warn' : 'tag'}>{r.escalate ? 'Commentary needed' : 'Within 5%'}</span>
                  </td>
                  <td>{r.escalate ? STATUS_LABEL[latest(r.region)?.status ?? 'not_started'] : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {updates &&
            escalations.map((r) => (
              <EscalationCard
                key={r.region}
                row={r}
                latest={latest(r.region)}
                history={updates.filter((u) => u.region === r.region)}
                email={email!}
                onSaved={refreshUpdates}
                onError={setError}
              />
            ))}
          <p className="muted">This tracker records status and commentary. It doesn't send email.</p>
        </>
      )}
    </main>
  );
}

function Comparison({ heading, rows }: { heading: string; rows: Array<{ name: string; actual: number; priorYear: number | null }> }) {
  return (
    <table className="compact">
      <thead>
        <tr>
          <th>{heading}</th>
          <th className="num">This quarter</th>
          <th className="num">Same quarter last year</th>
          <th className="num">Change</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.name}>
            <td>{r.name}</td>
            <td className="num">{money(r.actual)}</td>
            <td className="num">{r.priorYear === null ? 'n/a' : money(r.priorYear)}</td>
            <td className="num">{r.priorYear ? signedPct((r.actual - r.priorYear) / r.priorYear) : 'n/a'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Metric({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: 'warn' }) {
  return (
    <div className="metric">
      <span className="label">{label}</span>
      <span className={tone ? `value ${tone}` : 'value'}>{value}</span>
      {note && <span className="note">{note}</span>}
    </div>
  );
}

function EscalationCard({
  row,
  latest,
  history,
  email,
  onSaved,
  onError,
}: {
  row: RegionRow;
  latest: EscalationUpdate | undefined;
  history: EscalationUpdate[];
  email: string;
  onSaved: () => Promise<void>;
  onError: (message: string | null) => void;
}) {
  const [owner, setOwner] = useState(latest?.owner ?? '');
  const [status, setStatus] = useState<Status>(latest?.status ?? 'not_started');
  const [commentary, setCommentary] = useState(latest?.commentary ?? '');
  const [breakdown, setBreakdown] = useState<Breakdown | null>(null);
  const [busy, setBusy] = useState(false);
  const id = row.region.toLowerCase().replace(/\W+/g, '-');

  const showBreakdown = () => {
    setBusy(true);
    Promise.all([loadCategories(row.region), loadBikeLines(row.region)])
      .then(([categories, bikeLines]) => setBreakdown({ categories, bikeLines }))
      .catch((err) => onError(`The breakdown query failed: ${errorText(err)}`))
      .finally(() => setBusy(false));
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    onError(null);
    try {
      await client.data.EscalationUpdate.create({
        id: crypto.randomUUID(),
        fiscalQuarter: QUARTER,
        region: row.region,
        status,
        owner: owner.trim(),
        commentary: commentary.trim(),
        updatedBy: email,
        createdAt: new Date(),
      });
    } catch (err) {
      onError(`Save failed: ${errorText(err)}`);
      setBusy(false);
      return;
    }
    try {
      await onSaved();
    } catch (err) {
      onError(`Saved, but the history couldn't refresh: ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>
        {row.region} <span className="pct">{signedPct(row.variancePct ?? 0)} vs plan</span>
      </h2>
      <p>
        {money(row.actual)} actual against {money(row.plan ?? 0)} plan. Commentary to the Regional Finance Desk
        (variance-desk@contoso.com) within 2 business days.
      </p>

      <button type="button" onClick={showBreakdown} disabled={busy}>
        What moved? (live, by category and bike line)
      </button>
      {breakdown && (
        <>
          <Comparison heading="Category" rows={breakdown.categories} />
          <Comparison heading="Bike line" rows={breakdown.bikeLines} />
        </>
      )}

      <form onSubmit={save}>
        <label htmlFor={`${id}-owner`}>Owner</label>
        <input id={`${id}-owner`} value={owner} onChange={(e) => setOwner(e.target.value)} maxLength={128} required />
        <label htmlFor={`${id}-status`}>Status</label>
        <select id={`${id}-status`} value={status} onChange={(e) => setStatus(e.target.value as Status)}>
          {(Object.keys(STATUS_LABEL) as Status[]).map((s) => (
            <option key={s} value={s}>{STATUS_LABEL[s]}</option>
          ))}
        </select>
        <label htmlFor={`${id}-commentary`}>Commentary</label>
        <textarea
          id={`${id}-commentary`}
          value={commentary}
          onChange={(e) => setCommentary(e.target.value)}
          maxLength={2000}
          rows={3}
          required
        />
        <button type="submit" className="primary" disabled={busy}>Save update</button>
      </form>

      {latest && (
        <p className="muted">
          Last saved by {latest.updatedBy} on {new Date(latest.createdAt).toLocaleString()} · {history.length}{' '}
          {history.length === 1 ? 'entry' : 'entries'} in history
        </p>
      )}
    </section>
  );
}
