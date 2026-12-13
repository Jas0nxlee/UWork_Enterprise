import React from 'react';

import { DSH_ENGINE_NAME, DSH_OPEN_SOURCE_REPO_URL } from '../../constants/openSource';
import { i18nService } from '../../services/i18n';

/** Footer acknowledgement for the bundled DeepSeek Harness engine. */
export const AboutEngineAcknowledgement: React.FC<{ onAction: () => void }> = ({ onAction }) => {
  const [before, after = ''] = i18nService.t('aboutEngineAcknowledgement').split('{link}');

  return (
    <p className="mt-4 text-center text-xs text-secondary">
      {before}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onAction();
          void window.electron.shell.openExternal(DSH_OPEN_SOURCE_REPO_URL);
        }}
        className="inline bg-transparent border-none appearance-none p-0 text-inherit underline decoration-secondary/40 underline-offset-2 cursor-pointer hover:text-foreground hover:decoration-foreground/60 focus:outline-none focus-visible:underline transition-colors"
      >
        {DSH_ENGINE_NAME}
      </button>
      {after}
    </p>
  );
};
