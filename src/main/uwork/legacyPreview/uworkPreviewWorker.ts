import os from 'node:os';
import { parentPort, workerData } from 'node:worker_threads';

import { previewLegacyUwork } from './preview';

parentPort?.postMessage(previewLegacyUwork({
  home: os.homedir(),
  env: process.env,
  scratch: workerData.scratch,
  selected: workerData.selected,
}));
