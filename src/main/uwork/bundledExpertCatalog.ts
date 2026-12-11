import { parseExpertCatalog } from '../../shared/agent/expertCatalogValidation';
import { remoteAvatarKeys } from '../libs/expertStore';
import snapshot from './engineering-experts.json';

export const bundledExpertCatalog = parseExpertCatalog(snapshot);
export const bundledExpertAvatarKeys = remoteAvatarKeys(bundledExpertCatalog);
