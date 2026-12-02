import { randomUUID } from 'node:crypto';
import { BlobServiceClient, StorageSharedKeyCredential } from '@azure/storage-blob';
import { DefaultAzureCredential } from '@azure/identity';
import { loadConfig } from '../../src/server/config.js';
import { createBlobGlossaryStore, type GlossaryStore } from '../../src/server/glossary/store.js';

/** Test-only blob names never touch the real team glossary document `glossary.json`. */
export function testBlobName(): string {
  return `it-${randomUUID()}.json`;
}

function glossaryConfig() {
  return loadConfig(process.env).glossary;
}

/** A new store instance over the injected dev instance, as a fresh server process would create it. */
export function newStore(blobName: string): GlossaryStore {
  const cfg = glossaryConfig();
  return createBlobGlossaryStore({ ...cfg, blobName });
}

/** Deletes a test blob (if it exists) through the SDK, using the injected auth mode. */
export async function deleteTestBlob(blobName: string): Promise<void> {
  if (!blobName.startsWith('it-')) throw new Error('refusing to delete a non-test blob');
  const cfg = glossaryConfig();
  const credential =
    cfg.auth.mode === 'credential' ? new StorageSharedKeyCredential(cfg.account, cfg.auth.key) : new DefaultAzureCredential();
  const service = new BlobServiceClient(`https://${cfg.endpointHost}`, credential);
  await service.getContainerClient(cfg.container).getBlockBlobClient(blobName).deleteIfExists();
}
