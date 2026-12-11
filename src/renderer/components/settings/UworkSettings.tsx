import './uworkSettings.css';

import { useEffect, useState } from 'react';

import type { UworkOverview, UworkState } from '../../../shared/uwork/types';
import { i18nService } from '../../services/i18n';
import { uworkService } from '../../services/uwork';
import { UworkUsagePanel } from './UworkUsagePanel';

const t = (key: Parameters<typeof i18nService.t>[0]) => i18nService.t(key);

export function UworkSettings() {
  const service = uworkService();
  const [state, setState] = useState<UworkState | null>(null);
  const [org, setOrg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [record, setRecord] = useState<{ owner: string; overview: UworkOverview } | null>(null);
  const overview = record && record.owner === state?.account?.generation ? record.overview : null;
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
  const run = async (action: () => Promise<void>) => {
    setError(''); setBusy(true);
    try { await action(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  return <div className="space-y-4 text-foreground">
    <section className="uwork-settings-card space-y-3">
      <h4 className="font-semibold">{t('uworkAccount')}</h4>
      <div className="flex flex-wrap items-center gap-2">
        {state?.account ? <span>{state.account.name} · {state.organizations.find(o => o.orgId === state.account?.orgId)?.label}</span> :
          <select aria-label={t('uworkOrganization')} className="uwork-control" value={org} disabled={state?.signInPending} onChange={e => setOrg(e.target.value)}>
            {state?.organizations.map(o => <option key={o.orgId} value={o.orgId}>{o.label}</option>)}
          </select>}
        {state?.account || state?.signInPending ?
          <button className="uwork-control" onClick={() => void run(() => service.signOut())}>{state.signInPending ? t('cancel') : t('uworkSignOut')}</button> :
          <button className="uwork-control" disabled={!org || busy} onClick={() => void run(() => service.signIn(org))}>{t('uworkSignIn')}</button>}
      </div>
      {state?.account && <div className="space-y-2">
        <button className="uwork-control" disabled={busy} onClick={() => void run(async () => {
          const owner = state.account!.generation;
          const data = await service.overview();
          setRecord({ owner, overview: data });
        })}>{t('uworkOverview')}</button>
        {overview && <div className="space-y-1 text-sm">
          <p>{overview.endpoint}</p>
          {overview.keys.map(k => <p key={k.id}>{k.alias} · {k.maskedKey} · {k.status}</p>)}
          {overview.subscriptions.map((s, i) => <p key={s.planId + ':' + i}>{s.planTitle} · {s.amountUsed} / {s.amountTotal} · {s.status}</p>)}
        </div>}
      </div>}
      {state?.signInPending && <p role="status">{t('uworkScanning')}</p>}
      {state?.message && <p role="status">{state.message}</p>}
    </section>
    {state?.account && <>
      <section className="uwork-settings-card space-y-3">
        <h4 className="font-semibold">{t('uworkModels')}</h4>
        {state.syncing && <p role="status" className="text-xs text-muted">{t('uworkLoading')}</p>}
        {state.models.length ? <ul className="flex flex-wrap gap-2">{state.models.map(model => <li key={model.id} title={model.id}
          className="max-w-full break-all rounded-lg border border-border bg-surface-raised px-3 py-1.5 text-xs font-medium">{model.name}</li>)}</ul>
          : !state.syncing && <p className="text-sm text-muted">{t('uworkNoModels')}</p>}
        <button className="uwork-control" disabled={busy || state.syncing} onClick={() => void run(() => service.models(state.keyRequired, state.account!.generation))}>
          {state.keyRequired ? t('uworkCreateKey') : t('uworkRefreshModels')}</button>
      </section>
      <UworkUsagePanel key={state.account.generation} />
    </>}
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
  </div>;
}
