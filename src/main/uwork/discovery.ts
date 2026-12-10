import { type DiscoveredModel, type ModelDiscoveryModality } from '../../shared/providers/modelDiscovery';
import { type CatalogIndex,parseCatalog } from './public-model-catalog';

type FetchCatalog = (url: string, init?: RequestInit) => Promise<Response>;
let cached: CatalogIndex | undefined;
let nextRead = 0;
let pending: Promise<void> | undefined;

async function read(fetchImpl: FetchCatalog) {
  try {
    const response = await fetchImpl('https://models.dev/api.json', {
      credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(6500), headers: {accept: 'application/json'},
    });
    if (!response.ok || !response.body) { await response.body?.cancel(); throw new Error('Catalog unavailable'); }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.length;
        if (size > 32 * 1024 * 1024) throw new Error('Catalog exceeds size limit');
        chunks.push(part.value);
      }
    } finally { await reader.cancel(); reader.releaseLock(); }
    cached = parseCatalog(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    nextRead = Date.now() + 86_400_000;
  } catch {
    nextRead = Date.now() + 60_000;
  }
}

export async function enrichCustomModels(models: DiscoveredModel[], baseUrl: string, fetchImpl: FetchCatalog) {
  if (!models.length) return models;
  if (Date.now() >= nextRead) {
    pending ??= read(fetchImpl).finally(() => { pending = undefined; });
    await pending;
  }
  return models.map(model => {
    const match = cached?.match(baseUrl, model.id)?.model;
    if (!match) return model;
    const input = match.modalities?.input?.filter((v): v is ModelDiscoveryModality => v === 'text' || v === 'image');
    return {
      ...model,
      contextWindow: model.contextWindow ?? match.limit?.context,
      maxTokens: model.maxTokens ?? match.limit?.output,
      reasoning: model.reasoning ?? match.reasoning,
      inputModalities: model.inputModalities ?? (input?.length ? input : undefined),
      reasoningLevels: model.reasoningLevels ?? match.reasoning_options?.[0]?.values,
    };
  });
}
