import { contextBridge, ipcRenderer } from 'electron';

import { UworkChannel } from '../shared/uwork/constants';

// The sign-in renderer cannot reach the store, file tools or any account workspace.
contextBridge.exposeInMainWorld('electron', {
  uwork: {
    state: () => ipcRenderer.invoke(UworkChannel.state),
    signIn: (org: string) => ipcRenderer.invoke(UworkChannel.signIn, org),
    onChange(callback: () => void) {
      const listener = () => callback();
      ipcRenderer.on(UworkChannel.changed, listener);
      return () => { ipcRenderer.removeListener(UworkChannel.changed, listener); };
    },
  },
});
