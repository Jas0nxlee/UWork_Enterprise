import { useEffect, useMemo, useRef, useState } from 'react';

import type { CompanySkill } from '../../../main/uwork/market/types';
import type { UworkSkillReport } from '../../../shared/uwork/types';
import { i18nService } from '../../services/i18n';
import { confirmCompanySkill, uworkService } from '../../services/uwork';
import type { Skill } from '../../types/skill';
import { MANAGEMENT_META_TEXT, MANAGEMENT_TITLE_TEXT } from '../common/managementTypography';
import SkillIconTile from './SkillIconTile';
import SkillSecurityReport from './SkillSecurityReport';

const button = `inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-lg px-3 font-semibold disabled:opacity-50 ${MANAGEMENT_META_TEXT}`;
const t = (key: string) => i18nService.t(key);
type Review = { id: string; slug: string; report: UworkSkillReport };

interface CompanySkillMarketProps {
  query: string;
  readOnly?: boolean;
  installedSkills: Skill[];
  localSkillsReady: boolean;
  onInstalled(): Promise<void>;
}

export default function CompanySkillMarket({ query, readOnly, installedSkills, localSkillsReady, onInstalled }: CompanySkillMarketProps) {
  const [skills, setSkills] = useState<CompanySkill[]>([]);
  const [review, setReview] = useState<Review | null>(null);
  const installed = useMemo(() => new Set(installedSkills.flatMap(skill =>
    skill.marketSlug ? [skill.marketSlug] : [skill.id, skill.name])), [installedSkills]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const mounted = useRef(false);
  const pending = useRef('');
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (pending.current) void confirmCompanySkill(pending.current, 'cancel').catch(console.warn);
    };
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    uworkService().catalog().then(data => { if (active) setSkills(data); })
      .catch(e => { if (active) setError(String(e)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [revision]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await action(); } catch (e) { if (mounted.current) setError(String(e)); }
    finally { if (mounted.current) setBusy(false); }
  }
  async function install(skill: CompanySkill) {
    const result = await uworkService().install(skill.slug, skill.version);
    if (!result.success) throw new Error(result.error);
    if (result.pendingInstallId && result.auditReport) {
      if (!mounted.current) { await confirmCompanySkill(result.pendingInstallId, 'cancel'); return; }
      pending.current = result.pendingInstallId;
      setReview({ id: result.pendingInstallId, slug: skill.slug, report: result.auditReport });
    } else await onInstalled();
  }
  async function confirm(action: 'install' | 'installDisabled' | 'cancel') {
    if (!review) return;
    pending.current = '';
    const result = await confirmCompanySkill(review.id, action);
    if (!mounted.current) return;
    setReview(null);
    if (action !== 'cancel') {
      if (!result.success) throw new Error(result.error);
      await onInstalled();
    }
  }
  const term = query.trim().toLowerCase();
  const matches = skills.filter(s => [s.title, s.slug, s.summary].some(field => field.toLowerCase().includes(term)));
  return <section aria-label={t('uworkMarket')} className="space-y-3">
    <div className="flex justify-end"><button type="button" className={`${button} border border-border hover:bg-surface-raised`} disabled={loading || busy || !!review}
      onClick={() => setRevision(n => n + 1)}>{t('uworkLoadCatalog')}</button></div>
    {loading && <p role="status">{t('loading')}</p>}
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    {!loading && !error && !matches.length && <p>{t(term ? 'noSkillsAvailable' : 'uworkNoSkills')}</p>}
    {!loading && <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,280px),1fr))] gap-4">
      {matches.map(skill => <article key={skill.slug} data-skill-slug={skill.slug} className="flex min-w-0 flex-col rounded-2xl border border-border bg-surface p-4">
        <div className="mb-3 flex min-w-0 items-center gap-2">
          <SkillIconTile />
          <h3 title={skill.title} className={`min-w-0 flex-1 truncate font-semibold leading-snug text-foreground ${MANAGEMENT_TITLE_TEXT}`}>{skill.title}</h3>
          {installed.has(skill.slug) ? <span className={`shrink-0 whitespace-nowrap text-muted ${MANAGEMENT_META_TEXT}`}>{t('skillInstalled')}</span>
            : !readOnly && <button type="button" className={`${button} bg-action text-action-foreground hover:bg-action-hover`} disabled={!localSkillsReady || busy || !!review}
              onClick={() => void run(() => install(skill))}>{t('uworkInstall')}</button>}
        </div>
        <p title={skill.summary} className="mb-3 line-clamp-2 min-h-[2.6em] text-xs leading-relaxed text-secondary">{skill.summary}</p>
        <div className={`mt-auto text-muted ${MANAGEMENT_META_TEXT}`}>{skill.version}</div>
      </article>)}
    </div>}
    {review && <SkillSecurityReport report={review.report} isLoading={busy} onAction={action => void run(() => confirm(action))} />}
  </section>;
}
