import { useEffect, useState } from 'react';

import type { GatewayUsage, UsageMetric, UsagePeriod } from '../../../main/uwork/gatewayTypes';
import { i18nService } from '../../services/i18n';
import { uworkService } from '../../services/uwork';
import { plotTrend } from './uworkUsageTrend';

const t = (key: string) => i18nService.t(key);
const metricLabels: Record<UsageMetric, string> = { requests: 'uworkRequests', cost: 'uworkCost', tokens: 'uworkTotalTokens' };

function UsageDetails({ usage, metric }: { usage: GatewayUsage; metric: UsageMetric }) {
  const locale = i18nService.getLanguage();
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 8 });
  const date = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric' });
  const values = usage.trend.map(row => ({ id: row.date, value: metric === 'requests' ? row.requestCount : row[metric] }));
  const points = plotTrend(values);
  const summary = [
    ['uworkRequests', number.format(usage.summary.requestCount)],
    ['uworkTotalTokens', number.format(usage.summary.totalTokens)],
    ['uworkSuccess', new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(usage.summary.successRate)],
    ['uworkCost', number.format(usage.summary.cost)],
  ];
  const rangeDate = (value: string) => {
    const parsed = new Date(value);
    return Number.isNaN(parsed.valueOf()) ? value : date.format(parsed);
  };
  return <>
    <p className="text-xs text-muted">{rangeDate(usage.from)} – {rangeDate(usage.until)}</p>
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,135px),1fr))] gap-2">
      {summary.map(([label, value]) => <div key={label} className="min-w-0 rounded-xl border border-border bg-surface-raised/50 px-3.5 py-3">
        <dt className="text-xs text-secondary">{t(label)}</dt><dd className="mt-1 break-words text-lg font-semibold tabular-nums leading-tight">{value}</dd>
      </div>)}
    </dl>
    <section className="space-y-2">
      <h4 className="text-sm font-semibold">{t('uworkUsageTrend')} · {t(metricLabels[metric])}</h4>
      {points.length ? <>
        <figure className="rounded-xl border border-border px-3 py-2">
          <svg className="mx-auto block h-auto max-h-40 w-full text-primary" viewBox="0 0 600 160" role="img" aria-label={t('uworkUsageTrend')}>
            <path d="M16 144H584 M16 80H584 M16 16H584" className="stroke-border" fill="none" strokeDasharray="3 5" />
            <polyline points={points.map(p => `${p.x},${p.y}`).join(' ')} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" />
            {points.map((p, i) => <circle key={p.id} cx={p.x} cy={p.y} r="3.5" fill="currentColor"><title>{p.id} · {number.format(values[i].value)}</title></circle>)}
          </svg>
          <figcaption className="flex justify-between text-xs tabular-nums text-muted"><span>{points[0].id}</span>{points.length > 1 && <span>{points[points.length - 1].id}</span>}</figcaption>
        </figure>
        <details className="uwork-usage-table"><summary className="cursor-pointer py-2 text-xs font-medium text-secondary">{t('uworkUsageDaily')}</summary>
          <table><thead><tr><th>{t('uworkUsageDate')}</th><th>{t(metricLabels[metric])}</th></tr></thead>
            <tbody>{values.map(p => <tr key={p.id}><td>{p.id}</td><td>{number.format(p.value)}</td></tr>)}</tbody></table>
        </details>
      </> : <p className="text-sm text-muted">{t('uworkUsageEmpty')}</p>}
    </section>
    <section className="space-y-2">
      <h4 className="text-sm font-semibold">{t('uworkUsageByModel')}</h4>
      {usage.models.length ? <div className="uwork-usage-table overflow-x-auto rounded-xl border border-border">
        <table><thead><tr><th>{t('uworkUsageModel')}</th><th>{t('uworkRequests')}</th><th>{t('uworkCost')}</th></tr></thead>
          <tbody>{usage.models.map(row => <tr key={row.model}><td>{row.model}</td><td>{number.format(row.requestCount)}</td><td>{number.format(row.cost)}</td></tr>)}</tbody></table>
      </div> : <p className="text-sm text-muted">{t('uworkUsageEmpty')}</p>}
    </section>
  </>;
}

export function UworkUsagePanel() {
  const [period, setPeriod] = useState<UsagePeriod>('7d');
  const [metric, setMetric] = useState<UsageMetric>('requests');
  const [revision, setRevision] = useState(0);
  const [usage, setUsage] = useState<GatewayUsage | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    uworkService().usage(period, metric).then(data => { if (current) setUsage(data); })
      .catch(e => { if (current) setError(String(e)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [period, metric, revision]);
  return <section className="uwork-settings-card space-y-4" aria-busy={loading}>
    <div className="flex flex-wrap items-center justify-between gap-3"><h3>{t('uworkUsage')}</h3>
      <button className="uwork-control" disabled={loading} onClick={() => setRevision(n => n + 1)}>{t('refresh')}</button></div>
    <div className="flex flex-wrap gap-4">
      <label className="flex items-center gap-2 text-xs text-secondary">{t('uworkPeriod')}<select className="uwork-control" value={period} onChange={e => setPeriod(e.target.value as UsagePeriod)}>
        <option value="7d">{t('uworkWeek')}</option><option value="month">{t('uworkMonth')}</option><option value="30d">{t('uworkThirty')}</option>
      </select></label>
      <label className="flex items-center gap-2 text-xs text-secondary">{t('uworkMetric')}<select className="uwork-control" value={metric} onChange={e => setMetric(e.target.value as UsageMetric)}>
        {Object.entries(metricLabels).map(([id, label]) => <option value={id} key={id}>{t(label)}</option>)}
      </select></label>
    </div>
    {loading && <p role="status" className="text-xs text-muted">{t('loading')}</p>}
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    {usage?.period === period && usage.metric === metric && <UsageDetails usage={usage} metric={metric} />}
  </section>;
}
