import './index.css';

import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

import type { UworkState } from '../shared/uwork/types';
import FirstRunLoginIntroduction from './components/login/FirstRunLoginIntroduction';
import { uworkService } from './services/uwork';

function UworkLogin() {
  const [state, setState] = useState<UworkState>();
  const api = uworkService();
  useEffect(() => {
    const refresh = () => { void api.state().then(setState); };
    const unsubscribe = api.onChange(refresh);
    refresh();
    return unsubscribe;
  }, [api]);
  return <FirstRunLoginIntroduction forced uwork={state} onUworkSignIn={org => api.signIn(org)} />;
}

createRoot(document.getElementById('root')!).render(<UworkLogin />);
