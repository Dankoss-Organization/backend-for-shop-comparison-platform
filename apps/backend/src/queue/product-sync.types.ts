import { BulkReindexResult } from "../search/search-reindex.service";

export interface ProductSyncJobData {
  productId: string;
  source: string;
  requestedAt: string;
}

export interface SearchReindexJobData {
  mode: "full" | "incremental";
  since?: string;
  lookbackHours?: number;
  batchSize?: number;
  pruneDeleted?: boolean;
  source: string;
  requestedAt: string;
}

export interface ProductSyncJobResult {
  productId: string;
  offersCount: number;
  bestPrice: number | null;
  deleted?: boolean;
  cpuMetrics?: {
    checksum: number;
    durationMs: number;
    usedWorkerThread: boolean;
    threadId: number | null;
    iterations: number;
  };
  processedAt: string;
}

export type ProductSyncQueueJobData = ProductSyncJobData | SearchReindexJobData;
export type ProductSyncQueueJobResult = ProductSyncJobResult | BulkReindexResult;
