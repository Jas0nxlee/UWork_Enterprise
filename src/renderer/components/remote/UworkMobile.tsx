import { ComputerDesktopIcon, DevicePhoneMobileIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { MobileFailure, MobileStatus } from '@shared/uwork/mobile';
import { useId, useSyncExternalStore } from 'react';

import { i18nService } from '../../services/i18n';
import { uworkMobileService } from '../../services/uworkMobile';
import Modal from '../common/Modal';
import {
  SETTINGS_ACTION_BUTTON_CLASS,
  SettingsCard,
  SettingsItem,
  SettingsStatusBadge,
  SettingsStatusTone,
  SettingsSwitch,
} from '../settings/SettingsLayout';

const t = (key: string) => i18nService.t(key);

const statusLabels = {
  [MobileStatus.Off]: ['remoteDisabled', SettingsStatusTone.Neutral],
  [MobileStatus.Connecting]: ['remoteConnecting', SettingsStatusTone.Progress],
  [MobileStatus.Waiting]: ['uworkMobileWaiting', SettingsStatusTone.Warning],
  [MobileStatus.Verifying]: ['uworkMobileVerifying', SettingsStatusTone.Progress],
  [MobileStatus.Connected]: ['uworkMobileConnected', SettingsStatusTone.Success],
  [MobileStatus.Reconnecting]: ['remoteReconnecting', SettingsStatusTone.Progress],
  [MobileStatus.Failed]: ['remoteConnectionFailed', SettingsStatusTone.Danger],
} as const;

function failureLabel(detail?: string) {
  switch (detail) {
    case MobileFailure.Identity: return 'uworkMobileIdentityError';
    case MobileFailure.Directory: return 'uworkMobileDirectoryError';
    case MobileFailure.Relay: return 'uworkMobileRelayError';
    case MobileFailure.Session: return 'uworkMobileSessionError';
    default: return 'remoteUnavailable';
  }
}

export function UworkMobilePanel() {
  const { subscribe, getSnapshot, refresh } = uworkMobileService;
  const { state, busy, error } = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  if (!state) return (
    <div role="status" className="flex items-center justify-between gap-3 text-sm text-secondary">
      {t(error ?? 'remoteLoading')}
      {error && <button type="button" onClick={refresh} className={SETTINGS_ACTION_BUTTON_CLASS}>{t('retry')}</button>}
    </div>
  );

  const [label, tone] = statusLabels[state.status];
  const failure = !state.generation ? 'remoteLoginExpired'
    : state.status === MobileStatus.Failed ? failureLabel(state.detail) : null;
  return (
    <div className="space-y-4 text-foreground">
      <SettingsCard>
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          <ComputerDesktopIcon aria-hidden="true" className="h-6 w-6 shrink-0 text-secondary" />
          <div className="min-w-0 flex-1">
            <div className="text-xs text-secondary">{t('remoteThisComputer')}</div>
            <div className="break-all text-sm font-medium">{state.deviceName}</div>
          </div>
          <span role="status"><SettingsStatusBadge label={t(label)} tone={tone} /></span>
        </div>
        <SettingsItem
          title={t('uworkMobileAccess')}
          description={t('uworkMobileScope')}
          control={<SettingsSwitch label={t('uworkMobileAccess')} checked={state.enabled}
            disabled={busy || !state.generation} onClick={() => uworkMobileService.toggle(state)} />}
        />
        {failure && <p role="alert" className="px-4 py-3 text-sm text-destructive">{t(failure)}</p>}
      </SettingsCard>
      <div className="flex items-start gap-3 rounded-xl bg-surface-raised p-4">
        <DevicePhoneMobileIcon aria-hidden="true" className="h-5 w-5 shrink-0 text-secondary" />
        <div className="space-y-1">
          <h4 className="text-sm font-medium">{t('uworkMobileWorkbench')}</h4>
          <p className="text-sm leading-relaxed text-secondary">{t('uworkMobileInstructions')}</p>
        </div>
      </div>
      <p className="text-xs leading-5 text-secondary">{t('uworkMobileStop')}</p>
    </div>
  );
}

interface UworkMobileDialogProps {
  onClose: () => void;
  onOpenDeviceManagement?: () => void;
}

export function UworkMobileDialog({ onClose, onOpenDeviceManagement }: UworkMobileDialogProps) {
  const titleId = useId();
  return (
    <Modal onClose={onClose} onEscape={onClose}
      overlayClassName="fixed inset-0 z-50 flex items-center justify-center modal-backdrop px-4"
      className="modal-content w-full max-w-lg rounded-2xl border border-border bg-surface shadow-modal">
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="max-h-[90vh] space-y-4 overflow-y-auto p-5">
        <div className="flex items-center justify-between gap-3">
          <h3 id={titleId} className="text-base font-semibold text-foreground">{t('uworkMobileTitle')}</h3>
          <button type="button" autoFocus onClick={onClose} aria-label={t('close')}
            className="rounded-lg p-1.5 text-secondary hover:bg-surface-raised hover:text-foreground">
            <XMarkIcon aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>
        <UworkMobilePanel />
        {onOpenDeviceManagement && <button type="button" className={SETTINGS_ACTION_BUTTON_CLASS}
          onClick={onOpenDeviceManagement}>{t('remoteDeviceManagement')}</button>}
      </div>
    </Modal>
  );
}
