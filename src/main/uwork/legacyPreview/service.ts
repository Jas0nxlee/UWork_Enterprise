import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

import { LegacyPreviewStatus } from '../../../shared/uwork/constants';
import type { LegacyPreview } from '../../../shared/uwork/types';

export async function runLegacyPreview(selected?: string): Promise<LegacyPreview> {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'uwork-preview-'));
  let worker: Worker | undefined;
  try {
    // Vite places this worker next to main.js. Worker threads need a physical path in a packaged app.
    const directory = __dirname.replace(/([\\/][^\\/]+\.asar)(?=[\\/]|$)/u, '$1.unpacked');
    worker = new Worker(path.join(directory, 'uworkPreviewWorker.js'), {
      workerData: { scratch, selected },
      resourceLimits: { maxOldGenerationSizeMb: 192 },
    });
    const fallback: LegacyPreview = { status: LegacyPreviewStatus.Unavailable };
    const result = new Promise<LegacyPreview>(resolve => {
      worker.once('message', resolve);
      worker.once('error', () => resolve(fallback));
      worker.once('exit', () => resolve(fallback));
    });
    const timeout = setTimeout(() => void worker.terminate(), 60_000);
    return await result.finally(() => clearTimeout(timeout));
  } finally {
    await worker?.terminate();
    await fs.rm(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
}
