import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  Param,
  HttpCode,
  HttpException,
  BadRequestException,
  NotFoundException,
  InternalServerErrorException,
  ServiceUnavailableException,
  GatewayTimeoutException,
} from "@nestjs/common";
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiOkResponse,
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiUnauthorizedResponse,
  ApiInternalServerErrorResponse,
  ApiServiceUnavailableResponse,
  ApiGatewayTimeoutResponse,
  ApiQuery,
} from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { Roles } from "../auth/core/roles.decorator";
import { MeilisearchService } from "./meilisearch.service";
import {
  BulkReindexResult,
  SearchReindexService,
} from "./search-reindex.service";
import { ReindexSearchDto } from "./dto/reindex-search.dto";
import { SearchProductsQueryDto, SearchSuggestionsQueryDto } from "./dto/search-query.dto";
import {
  SearchResultsDto,
  HealthCheckResponseDto,
  IndexStatsResponseDto,
} from "./dto/search-result.dto";
import { SearchAdvancedQueryDto } from "./dto/search-filter.dto";
import { SearchAdvancedResultsDto } from "./dto/search-facets.dto";
import {
  buildSafeAdvancedFilter,
  sanitizeRawFilterExpression,
  validateFacets,
  validateSortExpression,
  validateSortFieldAndDirection,
} from "./search-query.sanitizer";

@ApiTags("search")
@Controller("api/v1/search")
export class SearchController {
  constructor(
    private readonly meilisearchService: MeilisearchService,
    private readonly searchReindexService?: SearchReindexService,
  ) {}

  private handleSearchError(error: unknown, operation: string): never {
    if (error instanceof HttpException) {
      throw error;
    }

    const err = error as Record<string, any> | undefined;
    const errorName = typeof err?.name === "string" ? err.name : "";
    const errorCode =
      typeof err?.code === "string"
        ? err.code
        : typeof err?.cause?.code === "string"
          ? err.cause.code
          : "";
    const errorMsg = error instanceof Error ? error.message : String(error);
    const httpStatus =
      typeof err?.httpStatus === "number"
        ? err.httpStatus
        : typeof err?.statusCode === "number"
          ? err.statusCode
          : undefined;

    if (
      errorName === "AbortError" ||
      errorName === "TimeoutError" ||
      errorCode === "ETIMEDOUT" ||
      errorCode === "ECONNABORTED" ||
      /timeout|timed out/i.test(errorMsg)
    ) {
      throw new GatewayTimeoutException(`${operation} timed out`);
    }

    if (
      errorName === "MeiliSearchCommunicationError" ||
      errorCode === "ECONNREFUSED" ||
      errorCode === "ENOTFOUND" ||
      errorCode === "EHOSTUNREACH" ||
      httpStatus === 502 ||
      httpStatus === 503
    ) {
      throw new ServiceUnavailableException(
        `${operation} failed: search service is unavailable`,
      );
    }

    throw new InternalServerErrorException(`${operation} failed: ${errorMsg}`);
  }

  @Get()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @HttpCode(200)
  @ApiOperation({
    summary: "Search products",
    description: "Full-text search across product catalog with filtering and sorting",
  })
  @ApiOkResponse({
    description: "Products found successfully",
    type: SearchResultsDto,
  })
  @ApiBadRequestResponse({
    description: "Invalid search parameters",
  })
  @ApiInternalServerErrorResponse({
    description: "Search service error",
  })
  @ApiServiceUnavailableResponse({
    description: "Search service unavailable",
  })
  @ApiGatewayTimeoutResponse({
    description: "Search service timeout",
  })
  async searchProducts(
    @Query() query: SearchProductsQueryDto,
  ): Promise<SearchResultsDto> {
    try {
      if (!query.q || query.q.trim().length === 0) {
        throw new BadRequestException("Search query (q) is required and cannot be empty");
      }

      const limit = query.limit || 20;
      const offset = query.offset || 0;
      const sanitizedFilter = query.filter
        ? sanitizeRawFilterExpression(query.filter)
        : undefined;
      const validatedSort = query.sort
        ? [validateSortExpression(query.sort)]
        : undefined;

      const result = await this.meilisearchService.searchProducts(query.q, {
        limit,
        offset,
        filter: sanitizedFilter,
        sort: validatedSort,
      });

      const totalPages = Math.ceil(result.totalHits / limit);
      const page = Math.floor(offset / limit) + 1;

      return {
        results: result.results,
        totalHits: result.totalHits,
        query: result.query,
        processingTimeMs: result.processingTimeMs,
        count: result.results.length,
        offset,
        limit,
        totalPages,
        page,
      };
    } catch (error) {
      this.handleSearchError(error, "Search");
    }
  }

  @Get("advanced")
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @HttpCode(200)
  @ApiOperation({
    summary: "Advanced product search",
    description:
      "Full-text search with advanced filtering, sorting, and faceted results",
  })
  @ApiOkResponse({
    description: "Advanced search results with facets",
    type: SearchAdvancedResultsDto,
  })
  @ApiBadRequestResponse({
    description: "Invalid search parameters",
  })
  @ApiInternalServerErrorResponse({
    description: "Search service error",
  })
  @ApiServiceUnavailableResponse({
    description: "Search service unavailable",
  })
  @ApiGatewayTimeoutResponse({
    description: "Search service timeout",
  })
  async advancedSearch(
    @Query() query: SearchAdvancedQueryDto,
  ): Promise<SearchAdvancedResultsDto> {
    try {
      if (!query.q || query.q.trim().length === 0) {
        throw new BadRequestException("Search query (q) is required and cannot be empty");
      }

      const page = query.page || 1;
      const limit = query.limit || 20;
      const offset = (page - 1) * limit;

      // Build escaped, whitelisted filter expression
      const filterString = buildSafeAdvancedFilter(query.filters);

      // Build whitelisted sort array
      const sortArray: string[] = [];
      if (query.sort?.field) {
        const direction = query.sort.direction || "asc";
        validateSortFieldAndDirection(query.sort.field, direction);
        sortArray.push(`${query.sort.field}:${direction}`);
      }

      // Parse and validate facets against whitelist
      const facetsToRetrieve = validateFacets(query.facets);

      // Perform search
      const result = await this.meilisearchService.advancedSearch(query.q, {
        limit,
        offset,
        filter: filterString,
        sort: sortArray.length > 0 ? sortArray : undefined,
        facets: facetsToRetrieve,
      });

      const totalPages = Math.ceil(result.totalHits / limit);

      // Prepare response
      const response: SearchAdvancedResultsDto = {
        results: result.results,
        totalHits: result.totalHits,
        query: result.query,
        processingTimeMs: result.processingTimeMs,
        count: result.results.length,
        offset,
        limit,
        totalPages,
        page,
        facets: result.facets,
        priceStats: result.priceStats,
        appliedFilters: {
          ...((query.filters?.category || query.filters?.categoryId) && {
            category: query.filters.category ?? query.filters.categoryId,
          }),
          ...(query.filters?.brand && { brand: query.filters.brand }),
          ...(query.filters?.minPrice !== undefined && { minPrice: query.filters.minPrice }),
          ...(query.filters?.maxPrice !== undefined && { maxPrice: query.filters.maxPrice }),
          ...(query.filters?.minDiscount !== undefined && {
            minDiscount: query.filters.minDiscount,
          }),
          ...(query.filters?.stores && { stores: query.filters.stores }),
        },
      };

      return response;
    } catch (error) {
      this.handleSearchError(error, "Advanced search");
    }
  }

  @Get("suggestions")
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @HttpCode(200)
  @ApiOperation({
    summary: "Get search suggestions (autocomplete)",
    description: "Returns partial matches for autocomplete functionality",
  })
  @ApiOkResponse({
    description: "Suggestions retrieved successfully",
    type: [String],
  })
  @ApiBadRequestResponse({
    description: "Invalid query parameters",
  })
  @ApiInternalServerErrorResponse({
    description: "Suggestion service error",
  })
  async getSearchSuggestions(
    @Query() query: SearchSuggestionsQueryDto,
  ): Promise<{
    suggestions: string[];
    query: string;
  }> {
    try {
      if (!query.q || query.q.trim().length === 0) {
        throw new BadRequestException("Query (q) is required and cannot be empty");
      }

      const limit = query.limit || 10;

      // Get suggestions by searching with partial query
      const result = await this.meilisearchService.searchProducts(query.q, {
        limit,
        offset: 0,
      });

      // Extract unique product names as suggestions
      const suggestions = [...new Set(result.results.map((p) => p.canonicalName))];

      return {
        suggestions: suggestions.slice(0, limit),
        query: query.q,
      };
    } catch (error) {
      this.handleSearchError(error, "Suggestions");
    }
  }

  @Get("health")
  @HttpCode(200)
  @ApiOperation({
    summary: "Check Meilisearch health",
    description: "Returns health status of Meilisearch instance",
  })
  @ApiOkResponse({
    description: "Health check completed",
    type: HealthCheckResponseDto,
  })
  @ApiInternalServerErrorResponse({
    description: "Health check failed",
  })
  async getHealth(): Promise<HealthCheckResponseDto> {
    const health = await this.meilisearchService.getHealthStatus();
    return {
      ...health,
      timestamp: Date.now(),
    };
  }

  @Get("stats")
  @HttpCode(200)
  @ApiOperation({
    summary: "Get index statistics",
    description: "Returns statistics about the current search index",
  })
  @ApiOkResponse({
    description: "Index statistics retrieved successfully",
    type: IndexStatsResponseDto,
  })
  @ApiInternalServerErrorResponse({
    description: "Failed to retrieve statistics",
  })
  async getStats(): Promise<IndexStatsResponseDto> {
    try {
      const stats = await this.meilisearchService.getIndexStats();
      return {
        ...stats,
        timestamp: Date.now(),
      };
    } catch (error) {
      this.handleSearchError(error, "Index statistics");
    }
  }

  @Get("task/:taskId")
  @HttpCode(200)
  @ApiOperation({
    summary: "Get task status",
    description: "Get status of an async indexation task",
  })
  @ApiQuery({
    name: "taskId",
    type: Number,
    description: "Task ID returned from indexation operation",
  })
  @ApiOkResponse({
    description: "Task status retrieved successfully",
    schema: {
      example: {
        taskUid: 1,
        indexUid: "products",
        status: "succeeded",
        type: "documentAdditionOrUpdate",
        enqueuedAt: "2026-05-18T10:00:00Z",
        startedAt: "2026-05-18T10:00:01Z",
        finishedAt: "2026-05-18T10:00:02Z",
        duration: 1000,
      },
    },
  })
  @ApiBadRequestResponse({
    description: "Invalid task ID",
  })
  async getTaskStatus(@Param("taskId") taskId: number) {
    const parsedTaskId = Number(taskId);
    if (!Number.isInteger(parsedTaskId) || parsedTaskId < 0) {
      throw new BadRequestException("Invalid task ID");
    }

    try {
      const task = await this.meilisearchService.getTaskStatus(parsedTaskId);
      return task;
    } catch (error) {
      const err = error as Record<string, any> | undefined;
      if (err?.code === "task_not_found" || err?.httpStatus === 404) {
        throw new NotFoundException(`Task '${parsedTaskId}' not found`);
      }
      this.handleSearchError(error, "Task status lookup");
    }
  }

  @Post("reindex")
  @Roles("admin")
  @Throttle({ default: { limit: 2, ttl: 60_000 } })
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Trigger bulk or incremental Meilisearch product reindex (Admin only)",
    description:
      "Reads products from PostgreSQL in batches and sends them to Meilisearch via addDocuments. Supports incremental reindexing by updatedAt and pruning deleted products.",
  })
  @ApiOkResponse({
    description: "Reindex completed and Meilisearch tasks enqueued",
  })
  @ApiBadRequestResponse({
    description: "Invalid reindex options (e.g., malformed `since` date)",
  })
  @ApiUnauthorizedResponse({
    description: "Authentication required",
  })
  @ApiForbiddenResponse({
    description: "Admin role required",
  })
  @ApiInternalServerErrorResponse({
    description: "Reindex failed due to search service error",
  })
  async triggerReindex(
    @Body() body: ReindexSearchDto = {},
  ): Promise<BulkReindexResult> {
    try {
      if (!this.searchReindexService) {
        throw new InternalServerErrorException(
          "Search reindex service is not available",
        );
      }

      let sinceDate: Date | undefined;
      if (body.since) {
        const parsed = new Date(body.since);
        if (Number.isNaN(parsed.getTime())) {
          throw new BadRequestException(
            `Invalid 'since' timestamp: "${body.since}"`,
          );
        }
        sinceDate = parsed;
      } else if (body.mode === "incremental") {
        sinceDate = new Date(Date.now() - 24 * 60 * 60 * 1000);
      }

      return await this.searchReindexService.reindexProducts({
        batchSize: body.batchSize,
        since: sinceDate,
        pruneDeleted: body.pruneDeleted,
      });
    } catch (error) {
      this.handleSearchError(error, "Search reindex");
    }
  }
}
