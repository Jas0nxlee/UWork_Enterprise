import type { UworkApi } from '../../shared/uwork/types';

export const uworkService = (): UworkApi => window.electron.uwork;
export const confirmCompanySkill = (id: string, action: 'install' | 'installDisabled' | 'cancel') =>
  window.electron.skills.confirmInstall(id, action);
