import { Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { MeilisearchService } from "./meilisearch.service";
import { MeilisearchProduct } from "./types/meilisearch.types";

export const DEFAULT_REINDEX_BATCH_SIZE = 1000;
export const MAX_REINDEX_BATCH_SIZE = 5000;

export interface BulkReindexOptions {
  batchSize?: number;
  since?: Date;
  pruneDeleted?: boolean;
}

export interface BulkReindexResult {
  mode: "full" | "incremental";
  since: string | null;
  batchSize: number;
  indexedCount: number;
  batchesSent: number;
  deletedCount: number;
  taskUids: number[];
  durationMs: number;
}

export interface ReindexableProductRecord {
  id: string;
  productId: string;
  canonicalName: string;
  brand: string | null;
  categoryId: string | null;
  mainImage: string | null;
  rawMaiImage: string | null;
  description: string | null;
  updatedAt: Date;
  category: { name: string } | null;
  offers: Array<{
    currentPrice: unknown;
    discountPrice: unknown;
    store: {
      brand: {
        name: string;
      };
    };
  }>;
}

export function mapProductToMeilisearchDocument(
  product: ReindexableProductRecord,
): MeilisearchProduct {
  let bestPrice: number | null = null;
  let oldPrice: number | null = null;
  let discountPercent: number | null = null;
  const storeNameSet = new Set<string>();

  for (const offer of product.offers) {
    if (offer.store?.brand?.name) {
      storeNameSet.add(offer.store.brand.name);
    }

    const currentPrice = Number(offer.currentPrice);
    const hasDiscount =
      offer.discountPrice !== null && offer.discountPrice !== undefined;
    const discountPrice = hasDiscount ? Number(offer.discountPrice) : null;
    const effectivePrice =
      discountPrice !== null && Number.isFinite(discountPrice)
        ? discountPrice
        : currentPrice;

    if (!Number.isFinite(effectivePrice)) {
      continue;
    }

    if (bestPrice === null || effectivePrice < bestPrice) {
      bestPrice = effectivePrice;
      if (
        discountPrice !== null &&
        Number.isFinite(currentPrice) &&
        currentPrice > discountPrice
      ) {
        oldPrice = currentPrice;
        discountPercent = Math.round(
          ((currentPrice - discountPrice) / currentPrice) * 100,
        );
      } else {
        oldPrice = null;
        discountPercent = null;
      }
    }
  }

  return {
    id: product.id,
    productId: product.productId,
    canonicalName: product.canonicalName,
    brand: product.brand ?? null,
    category: product.category?.name ?? "",
    categoryId: product.categoryId ?? "",
    media: product.mainImage ?? product.rawMaiImage ?? "",
    description: product.description ?? null,
    bestPrice,
    oldPrice,
    discountPercent,
    currency: "UAH",
    offersCount: product.offers.length,
    storeNames: Array.from(storeNameSet),
    updatedAt: product.updatedAt.getTime(),
  };
}

@Injectable()
export class SearchReindexService {
  private readonly logger = new Logger(SearchReindexService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly meilisearchService: MeilisearchService,
  ) {}

  async reindexProducts(
    options: BulkReindexOptions = {},
  ): Promise<BulkReindexResult> {
    const startedAt = Date.now();
    const rawBatchSize = options.batchSize ?? DEFAULT_REINDEX_BATCH_SIZE;
    const batchSize = Math.max(
      1,
      Math.min(MAX_REINDEX_BATCH_SIZE, Math.floor(rawBatchSize)),
    );
    const since = options.since;
    const mode: "full" | "incremental" = since ? "incremental" : "full";
    const shouldPruneDeleted = options.pruneDeleted ?? true;

    this.logger.log(
      `Starting ${mode} Meilisearch reindex (batchSize=${batchSize}, since=${since ? since.toISOString() : "none"}, pruneDeleted=${shouldPruneDeleted})`,
    );

    const whereClause = since
      ? {
          OR: [
            { updatedAt: { gte: since } },
            { offers: { some: { updatedAt: { gte: since } } } },
          ],
        }
      : undefined;

    let cursorId: string | undefined;
    let indexedCount = 0;
    let batchesSent = 0;
    const taskUids: number[] = [];

    while (true) {
      const products = (await this.prisma.product.findMany({
        where: whereClause,
        orderBy: { id: "asc" },
        take: batchSize,
        ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
        select: {
          id: true,
          productId: true,
          canonicalName: true,
          brand: true,
          categoryId: true,
          mainImage: true,
          rawMaiImage: true,
          description: true,
          updatedAt: true,
          category: {
            select: {
              name: true,
            },
          },
          offers: {
            select: {
              currentPrice: true,
              discountPrice: true,
              store: {
                select: {
                  brand: {
                    select: {
                      name: true,
                    },
                  },
                },
              },
            },
          },
        },
      })) as unknown as ReindexableProductRecord[];

      if (products.length === 0) {
        break;
      }

      const documents = products.map(mapProductToMeilisearchDocument);
      const task = await this.meilisearchService.indexProducts({
        documents,
        primaryKey: "id",
      });

      if (typeof task?.taskUid === "number") {
        taskUids.push(task.taskUid);
      }

      indexedCount += documents.length;
      batchesSent += 1;
      cursorId = products[products.length - 1].id;

      if (products.length < batchSize) {
        break;
      }
    }

    let deletedCount = 0;
    if (shouldPruneDeleted) {
      const pruneResult = await this.pruneDeletedProducts(batchSize);
      deletedCount = pruneResult.deletedCount;
      taskUids.push(...pruneResult.taskUids);
    }

    const durationMs = Date.now() - startedAt;

    this.logger.log(
      `Completed ${mode} Meilisearch reindex: indexed=${indexedCount}, batches=${batchesSent}, deleted=${deletedCount}, durationMs=${durationMs}`,
    );

    return {
      mode,
      since: since ? since.toISOString() : null,
      batchSize,
      indexedCount,
      batchesSent,
      deletedCount,
      taskUids,
      durationMs,
    };
  }

  async pruneDeletedProducts(
    batchSize = DEFAULT_REINDEX_BATCH_SIZE,
  ): Promise<{ deletedCount: number; taskUids: number[] }> {
    const indexedIds =
      await this.meilisearchService.getAllIndexedDocumentIds(batchSize);

    if (indexedIds.length === 0) {
      return { deletedCount: 0, taskUids: [] };
    }

    const dbProducts = await this.prisma.product.findMany({
      select: { id: true },
    });
    const dbIdSet = new Set(dbProducts.map((product) => product.id));

    const staleIds = indexedIds.filter((id) => !dbIdSet.has(id));
    if (staleIds.length === 0) {
      return { deletedCount: 0, taskUids: [] };
    }

    const deleteTasks = await this.meilisearchService.deleteProducts(
      staleIds,
      batchSize,
    );
    const taskUids = deleteTasks
      .map((t) => t.taskUid)
      .filter((uid): uid is number => typeof uid === "number");

    this.logger.log(
      `Pruned ${staleIds.length} deleted products from Meilisearch index`,
    );

    return {
      deletedCount: staleIds.length,
      taskUids,
    };
  }
}
