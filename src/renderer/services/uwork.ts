import type { UworkApi } from '../../shared/uwork/types';

export const uworkService = (): UworkApi => window.electron.uwork;

export async function retryUworkModels(service: Pick<UworkApi, 'state' | 'models'> = uworkService()) {
  const { account, syncing } = await service.state();
  if (account && !syncing) await service.models(false, account.generation);
}

export const confirmCompanySkill = (id: string, action: 'install' | 'installDisabled' | 'cancel') =>
  window.electron.skills.confirmInstall(id, action);
