import { BadRequestException, NotFoundException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ROLES_KEY } from "../auth/core/auth.constants";
import { PrismaService } from "../prisma/prisma.service";
import { ProductsService } from "../products/products.service";
import { SEARCH_REINDEX_JOB } from "../queue/product-sync.constants";
import { ProductSyncProcessor } from "../queue/product-sync.processor";
import { WorkerThreadsService } from "../queue/worker-threads.service";
import {
  MEILISEARCH_INDEX_SETTINGS,
  MeilisearchService,
} from "./meilisearch.service";
import {
  mapProductToMeilisearchDocument,
  ReindexableProductRecord,
  SearchReindexService,
} from "./search-reindex.service";
import { SearchController } from "./search.controller";

function makeProduct(
  id: string,
  overrides: Partial<ReindexableProductRecord> = {},
): ReindexableProductRecord {
  return {
    id,
    productId: `SKU-${id}`,
    canonicalName: `Product ${id}`,
    brand: "Barilla",
    categoryId: "cat-1",
    mainImage: `https://cdn.example.com/${id}.jpg`,
    rawMaiImage: null,
    description: "Desc",
    updatedAt: new Date("2026-12-05T10:00:00.000Z"),
    category: { name: "Pasta" },
    offers: [
      {
        currentPrice: "100.00",
        discountPrice: "80.00",
        store: { brand: { name: "Silpo" } },
      },
      {
        currentPrice: "95.00",
        discountPrice: null,
        store: { brand: { name: "ATB" } },
      },
    ],
    ...overrides,
  };
}

describe("SearchReindexService", () => {
  let service: SearchReindexService;
  let prismaMock: { product: { findMany: jest.Mock } };
  let meilisearchMock: {
    indexProducts: jest.Mock;
    getAllIndexedDocumentIds: jest.Mock;
    deleteProducts: jest.Mock;
  };

  beforeEach(() => {
    prismaMock = {
      product: {
        findMany: jest.fn(),
      },
    };
    meilisearchMock = {
      indexProducts: jest.fn(),
      getAllIndexedDocumentIds: jest.fn().mockResolvedValue([]),
      deleteProducts: jest.fn().mockResolvedValue([]),
    };

    service = new SearchReindexService(
      prismaMock as unknown as PrismaService,
      meilisearchMock as unknown as MeilisearchService,
    );
  });

  it("maps product record with bestPrice, discountPercent, and unique storeNames", () => {
    const doc = mapProductToMeilisearchDocument(makeProduct("p1"));

    expect(doc).toEqual({
      id: "p1",
      productId: "SKU-p1",
      canonicalName: "Product p1",
      brand: "Barilla",
      category: "Pasta",
      categoryId: "cat-1",
      media: "https://cdn.example.com/p1.jpg",
      description: "Desc",
      bestPrice: 80,
      oldPrice: 100,
      discountPercent: 20,
      currency: "UAH",
      offersCount: 2,
      storeNames: ["Silpo", "ATB"],
      updatedAt: new Date("2026-12-05T10:00:00.000Z").getTime(),
    });
  });

  it("reads products in batches with cursor pagination and prunes deleted products", async () => {
    prismaMock.product.findMany
      .mockResolvedValueOnce([makeProduct("p1"), makeProduct("p2")])
      .mockResolvedValueOnce([makeProduct("p3")])
      .mockResolvedValueOnce([{ id: "p1" }, { id: "p2" }, { id: "p3" }]);

    meilisearchMock.indexProducts
      .mockResolvedValueOnce({ taskUid: 10 })
      .mockResolvedValueOnce({ taskUid: 11 });
    meilisearchMock.getAllIndexedDocumentIds.mockResolvedValue([
      "p1",
      "p2",
      "p3",
      "deleted-1",
      "deleted-2",
    ]);
    meilisearchMock.deleteProducts.mockResolvedValue([{ taskUid: 12 }]);

    const result = await service.reindexProducts({ batchSize: 2 });

    expect(result.mode).toBe("full");
    expect(result.indexedCount).toBe(3);
    expect(result.batchesSent).toBe(2);
    expect(result.deletedCount).toBe(2);
    expect(result.taskUids).toEqual([10, 11, 12]);

    // Second batch uses cursor pagination from last ID of first batch
    expect(prismaMock.product.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        cursor: { id: "p2" },
        skip: 1,
        take: 2,
      }),
    );
    expect(meilisearchMock.deleteProducts).toHaveBeenCalledWith(
      ["deleted-1", "deleted-2"],
      2,
    );
  });

  it("supports incremental mode filtering by updatedAt and skipping pruning", async () => {
    const since = new Date("2026-12-05T00:00:00.000Z");
    prismaMock.product.findMany.mockResolvedValueOnce([makeProduct("p9")]);
    meilisearchMock.indexProducts.mockResolvedValueOnce({ taskUid: 42 });

    const result = await service.reindexProducts({
      since,
      batchSize: 1000,
      pruneDeleted: false,
    });

    expect(result.mode).toBe("incremental");
    expect(result.since).toBe(since.toISOString());
    expect(result.indexedCount).toBe(1);
    expect(result.deletedCount).toBe(0);
    expect(prismaMock.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { updatedAt: { gte: since } },
            { offers: { some: { updatedAt: { gte: since } } } },
          ],
        },
      }),
    );
    expect(meilisearchMock.getAllIndexedDocumentIds).not.toHaveBeenCalled();
  });
});

describe("MEILISEARCH_INDEX_SETTINGS & Admin Reindex Endpoint", () => {
  it("includes searchable, filterable (including discountPercent), and sortable attributes", () => {
    expect(MEILISEARCH_INDEX_SETTINGS.searchableAttributes).toEqual([
      "canonicalName",
      "brand",
      "description",
      "category",
    ]);
    expect(MEILISEARCH_INDEX_SETTINGS.filterableAttributes).toEqual(
      expect.arrayContaining([
        "category",
        "categoryId",
        "brand",
        "storeNames",
        "bestPrice",
        "discountPercent",
        "currency",
      ]),
    );
    expect(MEILISEARCH_INDEX_SETTINGS.sortableAttributes).toEqual([
      "bestPrice",
      "discountPercent",
      "updatedAt",
    ]);
  });

  it("protects POST /api/v1/search/reindex with @Roles('admin') and validates since date", async () => {
    const reflector = new Reflector();
    const roles = reflector.get<string[]>(
      ROLES_KEY,
      SearchController.prototype.triggerReindex,
    );
    expect(roles).toEqual(["admin"]);

    const reindexMock = {
      reindexProducts: jest.fn().mockResolvedValue({
        mode: "full",
        since: null,
        batchSize: 1000,
        indexedCount: 5,
        batchesSent: 1,
        deletedCount: 0,
        taskUids: [1],
        durationMs: 12,
      }),
    };
    const controller = new SearchController(
      {} as unknown as MeilisearchService,
      reindexMock as unknown as SearchReindexService,
    );

    await expect(
      controller.triggerReindex({ since: "not-a-date" }),
    ).rejects.toThrow(BadRequestException);

    const res = await controller.triggerReindex({
      mode: "incremental",
      batchSize: 500,
    });
    expect(res.indexedCount).toBe(5);
    expect(reindexMock.reindexProducts).toHaveBeenCalledWith({
      batchSize: 500,
      since: expect.any(Date),
      pruneDeleted: undefined,
    });
  });
});

describe("ProductSyncProcessor - Reindex & Deleted Product Handling", () => {
  it("delegates SEARCH_REINDEX_JOB to SearchReindexService", async () => {
    const reindexMock = {
      reindexProducts: jest.fn().mockResolvedValue({
        mode: "incremental",
        since: "2026-12-05T00:00:00.000Z",
        batchSize: 1000,
        indexedCount: 10,
        batchesSent: 1,
        deletedCount: 1,
        taskUids: [7],
        durationMs: 20,
      }),
    };
    const processor = new ProductSyncProcessor(
      {} as unknown as ProductsService,
      {} as unknown as MeilisearchService,
      {} as unknown as WorkerThreadsService,
      reindexMock as unknown as SearchReindexService,
    );

    const result = await processor.process({
      id: "job-1",
      name: SEARCH_REINDEX_JOB,
      data: {
        mode: "incremental",
        lookbackHours: 24,
        pruneDeleted: true,
        source: "daily-parser-schedule",
        requestedAt: new Date().toISOString(),
      },
    } as any);

    expect(reindexMock.reindexProducts).toHaveBeenCalledWith({
      batchSize: undefined,
      since: expect.any(Date),
      pruneDeleted: true,
    });
    expect((result as any).indexedCount).toBe(10);
  });

  it("removes deleted product from Meilisearch when single-product sync gets NotFoundException", async () => {
    const productsServiceMock = {
      getProductCard: jest
        .fn()
        .mockRejectedValue(new NotFoundException("Product not found")),
    };
    const meilisearchMock = {
      deleteProduct: jest.fn().mockResolvedValue({ taskUid: 99 }),
    };
    const processor = new ProductSyncProcessor(
      productsServiceMock as unknown as ProductsService,
      meilisearchMock as unknown as MeilisearchService,
      {} as unknown as WorkerThreadsService,
    );

    const result = await processor.process({
      id: "job-2",
      name: "sync-product",
      data: {
        productId: "deleted-prod-1",
        source: "api",
        requestedAt: new Date().toISOString(),
      },
    } as any);

    expect(meilisearchMock.deleteProduct).toHaveBeenCalledWith("deleted-prod-1");
    expect((result as any).deleted).toBe(true);
  });
});
