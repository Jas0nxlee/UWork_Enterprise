import { ChevronRightIcon, ExclamationTriangleIcon, FolderIcon, FolderOpenIcon } from '@heroicons/react/24/outline';
import { useState } from 'react';

import { LegacyDirectoryStatus, LegacyPreviewStatus } from '../../../shared/uwork/constants';
import type {
  LegacyPreview, LegacyPreviewProject, LegacyPreviewReport, LegacyPreviewSession,
} from '../../../shared/uwork/types';
import { i18nService } from '../../services/i18n';
import { uworkService } from '../../services/uwork';
import ManualDataMigrationAction from './ManualDataMigrationAction';
import { SettingsRow } from './SettingsLayout';
import { SETTINGS_DESCRIPTION_TEXT, SETTINGS_ITEM_TITLE_TEXT, SETTINGS_META_TEXT } from './settingsTypography';

const t = (key: string) => i18nService.t(key);
const count = (key: string, n: number) => t(key).replace('{n}', n.toLocaleString(i18nService.getLanguage()));
const statusText = {
  [LegacyPreviewStatus.Missing]: 'legacyUworkMissing',
  [LegacyPreviewStatus.Changed]: 'legacyUworkChanged',
  [LegacyPreviewStatus.Unavailable]: 'legacyUworkUnavailable',
  [LegacyPreviewStatus.Unsupported]: 'legacyUworkUnsupported',
  [LegacyPreviewStatus.PendingMove]: 'legacyUworkPending',
};

function DirectoryWarning({ status }: { status: LegacyDirectoryStatus }) {
  if (status === LegacyDirectoryStatus.Available) return null;
  return <span className="ml-2 text-amber-700 dark:text-amber-300">
    {t(status === LegacyDirectoryStatus.Missing ? 'legacyUworkMissingDirectory' : 'legacyUworkUncheckedDirectory')}
  </span>;
}

function AttachmentCounts({ attachments, missingAttachments, uncheckedAttachments }: Pick<LegacyPreviewSession,
  'attachments' | 'missingAttachments' | 'uncheckedAttachments'>) {
  if (!attachments) return null;
  return <span className="inline-flex flex-wrap gap-x-3">
    <span>{count('legacyUworkFileCount', attachments)}</span>
    {missingAttachments > 0 && <span className="text-amber-700 dark:text-amber-300">
      {count('legacyUworkMissingFiles', missingAttachments)}
    </span>}
    {uncheckedAttachments > 0 && <span>{count('legacyUworkUncheckedFiles', uncheckedAttachments)}</span>}
  </span>;
}

function SessionGroup({ name, sessions, roots = [], pinned }: Pick<LegacyPreviewProject, 'name' | 'sessions'>
  & Partial<Pick<LegacyPreviewProject, 'roots' | 'pinned'>>) {
  const [expanded, setExpanded] = useState(false);
  const archived = sessions.filter(session => session.archived).length;
  const needsReview = roots.some(root => root.status !== LegacyDirectoryStatus.Available)
    || sessions.some(item => item.cwdStatus !== LegacyDirectoryStatus.Available || item.missingAttachments || item.uncheckedAttachments);
  return <details className="group" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2.5 hover:bg-surface-raised [&::-webkit-details-marker]:hidden">
      <ChevronRightIcon className="h-3.5 w-3.5 shrink-0 text-secondary group-open:rotate-90" />
      {roots.length > 0 && <FolderIcon className="h-4 w-4 shrink-0 text-secondary" />}
      <span className="min-w-0 flex-1 break-words font-medium text-foreground">{name}</span>
      {needsReview && <span title={t('legacyUworkAttention')}>
        <ExclamationTriangleIcon aria-hidden="true" className="h-4 w-4 text-amber-700 dark:text-amber-300" />
        <span className="sr-only">{t('legacyUworkAttention')}</span>
      </span>}
      {pinned && <span>{t('legacyUworkPinned')}</span>}
      <span className="tabular-nums">{count('legacyUworkSessionCount', sessions.length)}</span>
      {archived > 0 && <span>{count('legacyUworkArchiveCount', archived)}</span>}
    </summary>
    {expanded && <div className="space-y-2 px-4 pb-3 pl-8">
      {roots.map(root => <div className="break-all" key={root.path}>
        {root.primary && roots.length > 1 && <span className="mr-2">{t('legacyUworkPrimary')}</span>}{root.path}
        <DirectoryWarning status={root.status} />
      </div>)}
      {sessions.length === 0 && <p>{t('legacyUworkEmpty')}</p>}
      <ul className="divide-y divide-border">
        {sessions.map((session, index) => <li key={index} className="space-y-1 py-2">
          <div className="flex items-start gap-2">
            <span className="min-w-0 flex-1 break-words text-foreground">{session.title || t('legacyUworkUntitled')}</span>
            {session.pinned && <span>{t('legacyUworkPinned')}</span>}
            {session.archived && <span>{t('legacyUworkArchived')}</span>}
          </div>
          {(roots.length !== 1 || roots[0].path !== session.cwd) && <p className="break-all">
            {session.cwd}<DirectoryWarning status={session.cwdStatus} />
          </p>}
          <div className="flex flex-wrap gap-x-3 tabular-nums">
            <span>{count('legacyUworkMessageCount', session.messages)}</span>
            <AttachmentCounts {...session} />
          </div>
        </li>)}
      </ul>
    </div>}
  </details>;
}

function PreviewReport({ report }: { report: LegacyPreviewReport }) {
  const sessions = [...report.projects.flatMap(p => p.sessions), ...report.unassigned, ...report.removedProject];
  const missingCwds = sessions.filter(item => item.cwdStatus === LegacyDirectoryStatus.Missing).length;
  const uncheckedCwds = sessions.filter(item => item.cwdStatus === LegacyDirectoryStatus.Unchecked).length;
  const totals = sessions.reduce((sum, item) => ({
    archived: sum.archived + Number(item.archived),
    messages: sum.messages + item.messages,
    attachments: sum.attachments + item.attachments,
    missingAttachments: sum.missingAttachments + item.missingAttachments,
    uncheckedAttachments: sum.uncheckedAttachments + item.uncheckedAttachments,
  }), { archived: 0, messages: 0, attachments: 0, missingAttachments: 0, uncheckedAttachments: 0 });
  const metrics = [
    ['legacyUworkProjects', report.projects.length], ['legacyUworkMatched', sessions.length],
    ['legacyUworkArchived', totals.archived], ['legacyUworkMessages', totals.messages],
  ] as const;
  return <div className={`mt-4 space-y-3 text-secondary ${SETTINGS_META_TEXT}`}>
    <div className="break-all">{report.root}</div>
    <dl className="grid grid-cols-2 gap-3 rounded-lg bg-surface-raised p-3 sm:grid-cols-4" role="status">
      {metrics.map(([key, n]) => <div key={key}>
        <dt>{t(key)}</dt>
        <dd className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">{n.toLocaleString(i18nService.getLanguage())}</dd>
      </div>)}
    </dl>
    <div className="space-y-1">
      <p>{count('legacyUworkIndexed', report.indexed)}{' '}
        {report.unverified > 0 && count('legacyUworkUnverified', report.unverified)}{' '}
        {report.unmatched > 0 && count('legacyUworkUnmatched', report.unmatched)}{' '}
        {report.deleted > 0 && count('legacyUworkDeleted', report.deleted)}
      </p>
      {report.duplicateSources > 0 && <p>{count('legacyUworkDuplicates', report.duplicateSources)}</p>}
      {report.conflictingSources > 0 && <p>{count('legacyUworkConflicts', report.conflictingSources)}</p>}
      {report.unreadable > 0 && <p>{count('legacyUworkUnreadable', report.unreadable)}</p>}
      {report.sharedUnavailable && <p>{t('legacyUworkSharedUnavailable')}</p>}
      {report.snapshots > 0 && <p>{count('legacyUworkSnapshots', report.snapshots)}</p>}
      {(report.remoteProjects > 0 || report.remoteTasks > 0) && <p>{t('legacyUworkRemote')
        .replace('{projects}', String(report.remoteProjects)).replace('{tasks}', String(report.remoteTasks))}</p>}
      <AttachmentCounts {...totals} />
      {missingCwds > 0 && <p className="text-amber-700 dark:text-amber-300">{count('legacyUworkMissingCwds', missingCwds)}</p>}
      {uncheckedCwds > 0 && <p>{count('legacyUworkUncheckedCwds', uncheckedCwds)}</p>}
    </div>
    <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
      {report.projects.map((project, index) => <SessionGroup key={index} {...project} />)}
      {report.unassigned.length > 0 && <SessionGroup name={t('legacyUworkUnassigned')} sessions={report.unassigned} />}
      {report.removedProject.length > 0 && <SessionGroup name={t('legacyUworkRemoved')} sessions={report.removedProject} />}
    </div>
  </div>;
}

export default function LegacyUworkPreview({ disabled }: { disabled: boolean }) {
  const [preview, setPreview] = useState<LegacyPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async (chooseDirectory = false) => {
    setBusy(true);
    try {
      const result = await uworkService().previewLegacy(chooseDirectory);
      if (result.status !== LegacyPreviewStatus.Cancelled) setPreview(result);
    } catch {
      setPreview({ status: LegacyPreviewStatus.Unavailable });
    } finally {
      setBusy(false);
    }
  };
  return <SettingsRow>
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-raised text-foreground">
          <FolderOpenIcon className="h-[18px] w-[18px]" />
        </span>
        <div className="min-w-0">
          <h4 className={`${SETTINGS_ITEM_TITLE_TEXT} font-medium text-foreground`}>{t('legacyUworkTitle')}</h4>
          <p className={`mt-0.5 text-secondary ${SETTINGS_DESCRIPTION_TEXT}`}>{t('legacyUworkDescription')}</p>
        </div>
      </div>
      <ManualDataMigrationAction disabled={disabled || busy} onClick={() => void load()}>
        {busy ? t('dataMigrationPreviewLoading') : preview ? t('legacyUworkRescan') : t('legacyUworkPreview')}
      </ManualDataMigrationAction>
    </div>
    {preview && preview.status !== LegacyPreviewStatus.Cancelled && <>
      {preview.status === LegacyPreviewStatus.Ready ? <PreviewReport key={preview.root} report={preview} />
        : <p role="status" className={`mt-3 text-secondary ${SETTINGS_DESCRIPTION_TEXT}`}>{t(statusText[preview.status])}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
        <button type="button" className="text-primary hover:underline disabled:opacity-50" disabled={busy || disabled}
          onClick={() => void load(true)}>{t('legacyUworkChoose')}</button>
        <button type="button" className="ml-auto text-secondary hover:text-foreground" disabled={busy}
          onClick={() => setPreview(null)}>{t('close')}</button>
      </div>
    </>}
  </SettingsRow>;
}
