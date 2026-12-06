import { InjectQueue } from "@nestjs/bullmq";
import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { JobState, Queue } from "bullmq";
import {
  DAILY_SEARCH_REINDEX_SCHEDULER_ID,
  DEFAULT_SEARCH_REINDEX_CRON,
  PRODUCT_SYNC_JOB,
  PRODUCT_SYNC_QUEUE,
  SEARCH_REINDEX_JOB,
} from "./product-sync.constants";
import {
  ProductSyncQueueJobData,
  ProductSyncQueueJobResult,
  SearchReindexJobData,
} from "./product-sync.types";
import { isTestEnvironment } from "./queue.module";

@Injectable()
export class ProductSyncQueueService implements OnModuleInit {
  private readonly logger = new Logger(ProductSyncQueueService.name);

  constructor(
    @InjectQueue(PRODUCT_SYNC_QUEUE)
    private readonly productSyncQueue: Queue<
      ProductSyncQueueJobData,
      ProductSyncQueueJobResult
    >,
  ) {}

  async onModuleInit(): Promise<void> {
    if (isTestEnvironment()) {
      return;
    }

    if (process.env.SEARCH_REINDEX_ENABLED === "false") {
      this.logger.log("Daily search reindex scheduler is disabled via SEARCH_REINDEX_ENABLED=false");
      return;
    }

    const cronPattern =
      process.env.SEARCH_REINDEX_CRON?.trim() || DEFAULT_SEARCH_REINDEX_CRON;
    const lookbackHoursRaw = Number(process.env.SEARCH_REINDEX_LOOKBACK_HOURS ?? 24);
    const lookbackHours =
      Number.isFinite(lookbackHoursRaw) && lookbackHoursRaw > 0
        ? lookbackHoursRaw
        : 24;

    if (typeof (this.productSyncQueue as any).upsertJobScheduler !== "function") {
      return;
    }

    try {
      await this.productSyncQueue.upsertJobScheduler(
        DAILY_SEARCH_REINDEX_SCHEDULER_ID,
        { pattern: cronPattern },
        {
          name: SEARCH_REINDEX_JOB,
          data: {
            mode: "incremental",
            lookbackHours,
            pruneDeleted: true,
            source: "daily-parser-schedule",
            requestedAt: new Date().toISOString(),
          },
          opts: {
            attempts: 3,
            backoff: {
              type: "exponential",
              delay: 10000,
            },
            removeOnComplete: 50,
            removeOnFail: 100,
          },
        },
      );

      this.logger.log(
        `Registered daily search reindex scheduler (${DAILY_SEARCH_REINDEX_SCHEDULER_ID}) with cron "${cronPattern}"`,
      );
    } catch (error) {
      this.logger.warn(
        `Failed to register daily search reindex scheduler: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  async enqueueBulkReindex(
    options: Omit<SearchReindexJobData, "requestedAt" | "source"> & {
      source?: string;
    },
  ) {
    const job = await this.productSyncQueue.add(
      SEARCH_REINDEX_JOB,
      {
        mode: options.mode,
        since: options.since,
        lookbackHours: options.lookbackHours,
        batchSize: options.batchSize,
        pruneDeleted: options.pruneDeleted ?? true,
        source: options.source?.trim() || "api",
        requestedAt: new Date().toISOString(),
      },
      {
        attempts: 3,
        backoff: {
          type: "exponential",
          delay: 10000,
        },
        removeOnComplete: 50,
        removeOnFail: 100,
      },
    );

    return {
      queue: PRODUCT_SYNC_QUEUE,
      jobName: SEARCH_REINDEX_JOB,
      jobId: String(job.id),
      status: "queued",
      createdAt: new Date().toISOString(),
    };
  }

  async enqueueProductSync(productId: string, source?: string) {
    const job = await this.productSyncQueue.add(
      PRODUCT_SYNC_JOB,
      {
        productId,
        source: source?.trim() || "api",
        requestedAt: new Date().toISOString(),
      },
      {
        attempts: 3,
        backoff: {
          type: "exponential",
          delay: 5000,
        },
        removeOnComplete: 100,
        removeOnFail: 500,
      },
    );

    return {
      queue: PRODUCT_SYNC_QUEUE,
      jobName: PRODUCT_SYNC_JOB,
      jobId: String(job.id),
      status: "queued",
      createdAt: new Date().toISOString(),
    };
  }

  async getSyncJobStatus(jobId: string) {
    const job = await this.productSyncQueue.getJob(jobId);
    if (!job) {
      return {
        jobId,
        status: "not_found",
      };
    }

    const state = await job.getState();

    return {
      queue: PRODUCT_SYNC_QUEUE,
      jobId,
      name: job.name,
      status: this.mapJobStatus(state),
      attemptsMade: job.attemptsMade,
      data: job.data,
      result: job.returnvalue ?? null,
      failedReason: job.failedReason ?? null,
      createdAt: job.timestamp ? new Date(job.timestamp).toISOString() : null,
      processedAt: job.processedOn ? new Date(job.processedOn).toISOString() : null,
      finishedAt: job.finishedOn ? new Date(job.finishedOn).toISOString() : null,
    };
  }

  private mapJobStatus(status: JobState | "unknown") {
    if (status === "completed") {
      return "completed";
    }

    if (status === "failed") {
      return "failed";
    }

    if (status === "active") {
      return "processing";
    }

    if (status === "waiting" || status === "prioritized" || status === "delayed") {
      return "queued";
    }

    return status;
  }
}
