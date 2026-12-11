import { AuthGateReason } from '@shared/auth/constants';
import React, { useEffect, useState } from 'react';

import type { UworkState } from '../../../shared/uwork/types';
import { i18nService } from '../../services/i18n';
import { reportOnboardingAction } from '../../services/onboardingAnalytics';
import ChatLoginExperienceModal from '../cowork/ChatLoginExperienceModal';
interface FirstRunLoginIntroductionProps {
  forced?: boolean;
  uwork?: UworkState | null;
  onUworkSignIn: (orgId: string) => Promise<void>;
  gateReason?: AuthGateReason | null;
}

const FirstRunLoginIntroduction: React.FC<FirstRunLoginIntroductionProps> = ({
  forced = false,
  uwork,
  onUworkSignIn,
  gateReason = AuthGateReason.FirstRun,
}) => {
  const [organization, setOrganization] = useState('');
  const [signInError, setSignInError] = useState('');
  const selectedOrg = organization || uwork?.organizations[0]?.orgId;
  const t = i18nService.t.bind(i18nService);
  const analyticsSource = forced ? 'forced_login_gate' : 'first_run_gate';

  useEffect(() => {
    reportOnboardingAction('login_introduction_exposure', {
      source: analyticsSource,
      authGateReason: gateReason ?? AuthGateReason.FirstRun,
    });
    // Exposure alone must never persist a completed first-run choice.
  }, [analyticsSource, gateReason]);

  const forcedNoticeKey = forced
    ? gateReason === AuthGateReason.SessionExpired
      ? 'forcedLoginSessionExpiredNotice'
      : gateReason === AuthGateReason.LoggedOut
        ? 'forcedLoginLoggedOutNotice'
        : null
    : null;

  const start = () => {
    if (!selectedOrg || uwork?.signInPending) return;
    setSignInError('');
    void onUworkSignIn(selectedOrg).catch(error => setSignInError(String(error)));
  };

  return (
    <ChatLoginExperienceModal
      loginPending={Boolean(uwork?.signInPending)}
      onStart={start}
      hideClose
      dismissOnBackdrop={false}
      allowEscape={false}
    >
      <div className="login-first-run-panel" data-testid={forced ? 'forced-login-welcome' : 'first-run-welcome'}>
        <div className="relative isolate">
          <p className="login-first-run-eyebrow">{t('chatLoginExperienceTitlePrefix')}</p>
          <h1 className="login-introduction-brand flex items-center gap-2 font-semibold tracking-[-1px]">
            <span className="uwork-wordmark uwork-wordmark-welcome" role="img" aria-label="UWork" />
          </h1>
          <p className="login-first-run-description">{t('uworkFirstRunDescription')}</p>
        </div>
        {forcedNoticeKey && (
          <p role="status" className="login-first-run-notice">
            {t(forcedNoticeKey)}
          </p>
        )}
        <div className="login-first-run-actions">
          <label className="flex items-center gap-2 text-sm">
            {t('uworkOrganization')}
            <select className="rounded-md border border-border bg-background px-2 py-1" value={selectedOrg || ''} disabled={uwork?.signInPending}
              onChange={event => setOrganization(event.target.value)}>
              {uwork?.organizations.map(org => <option key={org.orgId} value={org.orgId}>{org.label}</option>)}
            </select>
          </label>
          <button type="button" className="login-first-run-primary" disabled={!selectedOrg || uwork?.signInPending}
            onClick={start}>{t('uworkSignIn')}</button>
          {uwork?.signInPending && <p role="status">{t('uworkScanning')}</p>}
          {(uwork?.message || signInError) && <p role="alert">{uwork?.message || signInError}</p>}
        </div>
        <p className="login-first-run-agreement">{t('uworkTermsPending')}</p>
      </div>
    </ChatLoginExperienceModal>
  );
};

export default FirstRunLoginIntroduction;
