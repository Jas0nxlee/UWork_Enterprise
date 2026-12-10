import { useEffect, useRef, useState } from 'react';

import type { GatewayUsage, UsageMetric, UsagePeriod } from '../../../main/uwork/gatewayTypes';
import type { CompanySkill } from '../../../main/uwork/market/types';
import type { UworkOverview, UworkSkillReport, UworkState } from '../../../shared/uwork/types';
import { i18nService } from '../../services/i18n';
import { confirmCompanySkill, uworkService } from '../../services/uwork';
import SkillSecurityReport from '../skills/SkillSecurityReport';

const button = 'rounded-md border border-border px-3 py-1.5 text-sm hover:bg-secondary disabled:opacity-50';
const select = 'rounded-md border border-border bg-background px-2 py-1.5 text-sm';
const t = (key: Parameters<typeof i18nService.t>[0]) => i18nService.t(key);

export function UworkSettings() {
  const service = uworkService();
  const [state, setState] = useState<UworkState | null>(null);
  const [org, setOrg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [overview, setOverview] = useState<UworkOverview | null>(null);
  const [period, setPeriod] = useState<UsagePeriod>('7d');
  const [metric, setMetric] = useState<UsageMetric>('requests');
  const [usage, setUsage] = useState<GatewayUsage | null>(null);
  const [skills, setSkills] = useState<CompanySkill[] | null>(null);
  const [query, setQuery] = useState('');
  const [installed, setInstalled] = useState('');
  const [review, setReview] = useState<{ id: string; slug: string; report: UworkSkillReport } | null>(null);

  const usageVersion = useRef(0);
  const owner = state?.account?.generation;
  useEffect(() => {
    let revision = 0;
    const load = async () => {
      const current = ++revision;
      try {
        const next = await service.state();
        if (current !== revision) return;
        setState(next);
        setOrg(previous => previous || next.account?.orgId || next.organizations[0]?.orgId || '');
      } catch (e) { if (current === revision) setError(String(e)); }
    };
    const stop = service.onChange(() => { void load(); });
    void load();
    return () => { ++revision; stop(); };
  }, [service]);
  useEffect(() => { ++usageVersion.current; setUsage(null); }, [owner, period, metric]);
  useEffect(() => { setOverview(null); }, [owner]);
  const run = async (action: () => Promise<void>) => {
    setError(''); setBusy(true);
    try { await action(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const confirm = async (action: 'install' | 'installDisabled' | 'cancel') => {
    if (!review) return;
    const result = await confirmCompanySkill(review.id, action);
    setReview(null);
    if (!result.success && action !== 'cancel') throw new Error(result.error);
    if (action !== 'cancel') setInstalled(review.slug);
  };
  return <div className="space-y-7 text-foreground">
    <section className="space-y-3">
      <h4 className="font-semibold">{t('uworkAccount')}</h4>
      <div className="flex flex-wrap items-center gap-2">
        {state?.account ? <span>{state.account.name} · {state.organizations.find(o => o.orgId === state.account?.orgId)?.label}</span> :
          <select aria-label={t('uworkOrganization')} className={select} value={org} disabled={state?.signInPending} onChange={e => setOrg(e.target.value)}>
            {state?.organizations.map(o => <option key={o.orgId} value={o.orgId}>{o.label}</option>)}
          </select>}
        {state?.account || state?.signInPending ?
          <button className={button} onClick={() => void run(() => service.signOut())}>{state.signInPending ? t('cancel') : t('uworkSignOut')}</button> :
          <button className={button} disabled={!org || busy} onClick={() => void run(() => service.signIn(org))}>{t('uworkSignIn')}</button>}
      </div>
      {state?.signInPending && <p role="status">{t('uworkScanning')}</p>}
      {state?.message && <p role="status">{state.message}</p>}
    </section>
    {state?.account && <>
      <section className="space-y-2">
        <button className={button} disabled={busy} onClick={() => void run(async () => {
          const current = usageVersion.current;
          const data = await service.overview();
          if (current === usageVersion.current) setOverview(data);
        })}>{t('uworkOverview')}</button>
        {overview && <div className="space-y-1 text-sm">
          <p>{overview.endpoint}</p>
          {overview.keys.map(k => <p key={k.id}>{k.alias} · {k.maskedKey} · {k.status}</p>)}
          {overview.subscriptions.map((s, i) => <p key={s.planId + ':' + i}>{s.planTitle} · {s.amountUsed} / {s.amountTotal} · {s.status}</p>)}
        </div>}
      </section>
      <section className="space-y-3">
        <h4 className="font-semibold">{t('uworkModels')}</h4>
        <p className="text-sm">{state.syncing ? t('uworkLoading') : state.models.map(m => m.name).join(' · ') || t('uworkNoModels')}</p>
        <button className={button} disabled={busy || state.syncing} onClick={() => void run(() => service.models(state.keyRequired, state.account!.generation))}>
          {state.keyRequired ? t('uworkCreateKey') : t('uworkRefreshModels')}</button>
      </section>
      <section className="space-y-3">
        <h4 className="font-semibold">{t('uworkUsage')}</h4>
        <div className="flex flex-wrap gap-2">
          <select className={select} aria-label={t('uworkPeriod')} value={period} onChange={e => setPeriod(e.target.value as UsagePeriod)}>
            <option value="7d">{t('uworkWeek')}</option><option value="month">{t('uworkMonth')}</option><option value="30d">{t('uworkThirty')}</option>
          </select>
          <select className={select} aria-label={t('uworkMetric')} value={metric} onChange={e => setMetric(e.target.value as UsageMetric)}>
            <option value="requests">{t('uworkRequests')}</option><option value="tokens">Token</option><option value="cost">{t('uworkCost')}</option>
          </select>
          <button className={button} disabled={busy} onClick={() => void run(async () => {
            const current = ++usageVersion.current;
            const data = await service.usage(period, metric);
            if (current === usageVersion.current) setUsage(data);
          })}>{t('uworkReadUsage')}</button>
        </div>
        {usage && <div className="space-y-2 text-sm">
          <p>{usage.from} – {usage.until}</p>
          <p>{t('uworkRequests')} {usage.summary.requestCount} · Token {usage.summary.totalTokens} · {t('uworkSuccess')} {(usage.summary.successRate * 100).toFixed(1)}% · {t('uworkCost')} {usage.summary.cost}</p>
          <table className="w-full text-left"><tbody>{usage.trend.map(row => <tr key={row.date}><th>{row.date}</th><td>{metric === 'requests' ? row.requestCount : row[metric]}</td></tr>)}</tbody></table>
          {usage.models.map(m => <p key={m.model}>{m.model} · {t('uworkRequests')} {m.requestCount} · {t('uworkCost')} {m.cost}</p>)}
        </div>}
      </section>
    </>}
    <section className="space-y-3">
      <div className="flex items-center justify-between"><h4 className="font-semibold">{t('uworkMarket')}</h4>
        <button className={button} disabled={busy || !!review} onClick={() => void run(async () => setSkills(await service.catalog()))}>{t('uworkLoadCatalog')}</button></div>
      {skills && <input className={select} aria-label={t('uworkSearch')} placeholder={t('uworkSearch')} value={query} onChange={e => setQuery(e.target.value)} />}
      {skills?.filter(s => (s.title + s.slug + s.summary).toLowerCase().includes(query.trim().toLowerCase())).map(s =>
        <div key={s.slug} className="flex items-start justify-between gap-4 border-b border-border py-2">
          <div><strong>{s.title}</strong> <small>{s.version}</small><p className="text-sm text-muted-foreground">{s.summary}</p></div>
          <button className={button} disabled={busy || !!review} onClick={() => void run(async () => {
            const result = await service.install(s.slug, s.version);
            if (!result.success) throw new Error(result.error);
            if (result.pendingInstallId && result.auditReport) setReview({id: result.pendingInstallId, slug: s.slug, report: result.auditReport});
            else setInstalled(s.slug);
          })}>{t('uworkInstall')}</button>
        </div>)}
      {skills?.length === 0 && <p>{t('uworkNoSkills')}</p>}
      {review && <SkillSecurityReport report={review.report} isLoading={busy} onAction={action => void run(() => confirm(action))} />}
      {installed && <p role="status">{installed} · {t('uworkInstalled')}</p>}
    </section>
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
  </div>;
}
