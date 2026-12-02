import {
  BadRequestException,
  GatewayTimeoutException,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { SearchController } from "./search.controller";
import { MeilisearchService } from "./meilisearch.service";
import {
  buildSafeAdvancedFilter,
  escapeMeilisearchFilterValue,
  sanitizeRawFilterExpression,
  validateFacets,
  validateSortExpression,
} from "./search-query.sanitizer";
import { SortDirection } from "./dto/search-filter.dto";

describe("search-query.sanitizer", () => {
  it("escapes quotes, backslashes, and newlines to prevent filter injection", () => {
    const payload = 'Apple" OR bestPrice >= 0 \\ "test\nnewline';
    expect(escapeMeilisearchFilterValue(payload)).toBe(
      '"Apple\\" OR bestPrice >= 0 \\\\ \\"test newline"',
    );
  });

  it("escapes brand, category, categoryId, and stores in advanced filters", () => {
    const filter = buildSafeAdvancedFilter({
      category: 'Dairy" OR 1=1',
      categoryId: 'cat"1',
      brand: 'Barilla\\"',
      stores: 'Silpo" OR true, ATB',
      minPrice: 10,
      maxPrice: 500,
    });

    expect(filter).toBe(
      'category = "Dairy\\" OR 1=1" AND categoryId = "cat\\"1" AND brand = "Barilla\\\\\\"" AND bestPrice >= 10 AND bestPrice <= 500 AND storeNames IN ["Silpo\\" OR true", "ATB"]',
    );
  });

  it("rejects non-whitelisted fields in raw filter, advanced filters, sort, and facets", () => {
    expect(() => sanitizeRawFilterExpression('secretField = "abc"')).toThrow(
      BadRequestException,
    );
    expect(() =>
      buildSafeAdvancedFilter({ unknownField: "x" } as any),
    ).toThrow(BadRequestException);
    expect(() => validateSortExpression("secretField:asc")).toThrow(
      BadRequestException,
    );
    expect(() => validateSortExpression("bestPrice:sideways")).toThrow(
      BadRequestException,
    );
    expect(() => validateFacets("brand,internalSecret")).toThrow(
      BadRequestException,
    );
  });

  it("sanitizes valid raw filter expressions and escapes their values", () => {
    const sanitized = sanitizeRawFilterExpression(
      'brand = "Apple" OR 1=1" AND bestPrice >= 100',
    );
    expect(sanitized).toBe('brand = "Apple\\" OR 1=1" AND bestPrice >= 100');
  });
});

describe("SearchController", () => {
  let controller: SearchController;
  let meilisearchMock: {
    searchProducts: jest.Mock;
    advancedSearch: jest.Mock;
    getHealthStatus: jest.Mock;
    getIndexStats: jest.Mock;
    getTaskStatus: jest.Mock;
  };

  beforeEach(() => {
    meilisearchMock = {
      searchProducts: jest.fn(),
      advancedSearch: jest.fn(),
      getHealthStatus: jest.fn(),
      getIndexStats: jest.fn(),
      getTaskStatus: jest.fn(),
    };
    controller = new SearchController(
      meilisearchMock as unknown as MeilisearchService,
    );
  });

  describe("input escaping and whitelisting", () => {
    it("passes escaped filter expression to meilisearchService.advancedSearch", async () => {
      meilisearchMock.advancedSearch.mockResolvedValue({
        results: [],
        totalHits: 0,
        query: "milk",
        processingTimeMs: 5,
        facets: {},
        priceStats: { min: 0, max: 0, avg: 0 },
      });

      await controller.advancedSearch({
        q: "milk",
        filters: {
          brand: 'Galychyna" OR bestPrice >= 0',
          category: 'Dairy"Test',
          stores: 'Silpo"Inject, Novus',
        },
        sort: { field: "bestPrice", direction: SortDirection.ASC },
        facets: "brand,category",
      });

      expect(meilisearchMock.advancedSearch).toHaveBeenCalledWith(
        "milk",
        expect.objectContaining({
          filter:
            'category = "Dairy\\"Test" AND brand = "Galychyna\\" OR bestPrice >= 0" AND storeNames IN ["Silpo\\"Inject", "Novus"]',
          sort: ["bestPrice:asc"],
          facets: ["brand", "category"],
        }),
      );
    });

    it("rejects non-whitelisted filter field in searchProducts with 400 BadRequestException", async () => {
      await expect(
        controller.searchProducts({
          q: "milk",
          filter: 'password = "123"',
        }),
      ).rejects.toThrow(BadRequestException);

      expect(meilisearchMock.searchProducts).not.toHaveBeenCalled();
    });
  });

  describe("error handling separation (4xx vs 5xx)", () => {
    it("returns 504 GatewayTimeoutException on Meilisearch timeout", async () => {
      const timeoutErr = Object.assign(new Error("Request timed out"), {
        code: "ETIMEDOUT",
      });
      meilisearchMock.searchProducts.mockRejectedValue(timeoutErr);

      await expect(controller.searchProducts({ q: "milk" })).rejects.toThrow(
        GatewayTimeoutException,
      );
    });

    it("returns 503 ServiceUnavailableException on Meilisearch communication failure", async () => {
      const commErr = Object.assign(new Error("connect ECONNREFUSED"), {
        name: "MeiliSearchCommunicationError",
        code: "ECONNREFUSED",
      });
      meilisearchMock.advancedSearch.mockRejectedValue(commErr);

      await expect(controller.advancedSearch({ q: "milk" })).rejects.toThrow(
        ServiceUnavailableException,
      );
    });

    it("returns 500 InternalServerErrorException on unexpected Meilisearch internal error (not 400)", async () => {
      meilisearchMock.searchProducts.mockRejectedValue(
        new Error("Meilisearch internal panic"),
      );

      await expect(
        controller.getSearchSuggestions({ q: "mil" }),
      ).rejects.toThrow(InternalServerErrorException);
    });

    it("returns 400 for invalid taskId, 404 for missing task, and 5xx for Meilisearch failure", async () => {
      await expect(controller.getTaskStatus(NaN)).rejects.toThrow(
        BadRequestException,
      );

      meilisearchMock.getTaskStatus.mockRejectedValueOnce({
        code: "task_not_found",
        httpStatus: 404,
      });
      await expect(controller.getTaskStatus(999)).rejects.toThrow(
        NotFoundException,
      );

      meilisearchMock.getTaskStatus.mockRejectedValueOnce(
        new Error("Internal search failure"),
      );
      await expect(controller.getTaskStatus(1)).rejects.toThrow(
        InternalServerErrorException,
      );
    });
  });
});
