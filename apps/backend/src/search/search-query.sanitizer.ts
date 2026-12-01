import { BadRequestException } from "@nestjs/common";
import { SearchFilterDto } from "./dto/search-filter.dto";

export const ALLOWED_FILTER_FIELDS = new Set<string>([
  "category",
  "categoryId",
  "brand",
  "storeNames",
  "bestPrice",
  "discountPercent",
  "currency",
]);

export const ALLOWED_NUMERIC_FILTER_FIELDS = new Set<string>([
  "bestPrice",
  "discountPercent",
]);

export const ALLOWED_SORT_FIELDS = new Set<string>([
  "bestPrice",
  "discountPercent",
  "canonicalName",
  "updatedAt",
]);

export const ALLOWED_SORT_DIRECTIONS = new Set<string>(["asc", "desc"]);

export const ALLOWED_FACET_FIELDS = new Set<string>([
  "category",
  "categoryId",
  "brand",
  "storeNames",
  "currency",
]);

export const ALLOWED_ADVANCED_FILTER_KEYS = new Set<string>([
  "category",
  "categoryId",
  "brand",
  "stores",
  "minPrice",
  "maxPrice",
  "minDiscount",
]);

/**
 * Escapes a string literal for Meilisearch filter expressions to prevent filter injection.
 */
export function escapeMeilisearchFilterValue(value: string): string {
  const sanitized = value.replace(/[\r\n\0]/g, " ").trim();
  const escaped = sanitized.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `"${escaped}"`;
}

/**
 * Validates and sanitizes a raw filter query string against ALLOWED_FILTER_FIELDS.
 * Supports AND-separated clauses like: category = "Electronics" AND bestPrice >= 100
 */
export function sanitizeRawFilterExpression(rawFilter: string): string {
  const clauses = rawFilter
    .split(/\s+AND\s+/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  if (clauses.length === 0) {
    throw new BadRequestException("Filter expression cannot be empty");
  }

  const sanitizedClauses = clauses.map((clause) => {
    const match = clause.match(
      /^([a-zA-Z_][a-zA-Z0-9_]*)\s*(=|!=|>=|<=|>|<)\s*(.+)$/,
    );

    if (!match) {
      throw new BadRequestException(
        `Invalid filter expression syntax: "${clause}"`,
      );
    }

    const [, field, operator, rawValue] = match;

    if (!ALLOWED_FILTER_FIELDS.has(field)) {
      throw new BadRequestException(
        `Filter field "${field}" is not allowed. Allowed fields: ${Array.from(ALLOWED_FILTER_FIELDS).join(", ")}`,
      );
    }

    const trimmedValue = rawValue.trim();

    if (ALLOWED_NUMERIC_FILTER_FIELDS.has(field)) {
      const numericVal = Number(trimmedValue);
      if (!Number.isFinite(numericVal)) {
        throw new BadRequestException(
          `Filter field "${field}" requires a valid numeric value`,
        );
      }
      return `${field} ${operator} ${numericVal}`;
    }

    if (operator !== "=" && operator !== "!=") {
      throw new BadRequestException(
        `Operator "${operator}" is not supported for field "${field}"`,
      );
    }

    const unquoted =
      (trimmedValue.startsWith('"') && trimmedValue.endsWith('"')) ||
      (trimmedValue.startsWith("'") && trimmedValue.endsWith("'"))
        ? trimmedValue.slice(1, -1)
        : trimmedValue;

    return `${field} ${operator} ${escapeMeilisearchFilterValue(unquoted)}`;
  });

  return sanitizedClauses.join(" AND ");
}

/**
 * Builds a safe, escaped Meilisearch filter expression from structured SearchFilterDto.
 */
export function buildSafeAdvancedFilter(filters?: SearchFilterDto): string {
  if (!filters) {
    return "";
  }

  for (const key of Object.keys(filters)) {
    if (!ALLOWED_ADVANCED_FILTER_KEYS.has(key)) {
      throw new BadRequestException(
        `Filter field "${key}" is not allowed. Allowed fields: ${Array.from(ALLOWED_ADVANCED_FILTER_KEYS).join(", ")}`,
      );
    }
  }

  const conditions: string[] = [];

  if (filters.category !== undefined && filters.category.trim().length > 0) {
    conditions.push(`category = ${escapeMeilisearchFilterValue(filters.category)}`);
  }

  if (filters.categoryId !== undefined && filters.categoryId.trim().length > 0) {
    conditions.push(
      `categoryId = ${escapeMeilisearchFilterValue(filters.categoryId)}`,
    );
  }

  if (filters.brand !== undefined && filters.brand.trim().length > 0) {
    conditions.push(`brand = ${escapeMeilisearchFilterValue(filters.brand)}`);
  }

  if (filters.minPrice !== undefined) {
    const minPrice = Number(filters.minPrice);
    if (!Number.isFinite(minPrice) || minPrice < 0) {
      throw new BadRequestException("minPrice must be a valid non-negative number");
    }
    conditions.push(`bestPrice >= ${minPrice}`);
  }

  if (filters.maxPrice !== undefined) {
    const maxPrice = Number(filters.maxPrice);
    if (!Number.isFinite(maxPrice) || maxPrice < 0) {
      throw new BadRequestException("maxPrice must be a valid non-negative number");
    }
    conditions.push(`bestPrice <= ${maxPrice}`);
  }

  if (filters.minDiscount !== undefined) {
    const minDiscount = Number(filters.minDiscount);
    if (!Number.isFinite(minDiscount) || minDiscount < 0 || minDiscount > 100) {
      throw new BadRequestException(
        "minDiscount must be a valid number between 0 and 100",
      );
    }
    conditions.push(`discountPercent >= ${minDiscount}`);
  }

  if (filters.stores !== undefined && filters.stores.trim().length > 0) {
    const stores = filters.stores
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
      .map((s) => escapeMeilisearchFilterValue(s));

    if (stores.length > 0) {
      conditions.push(`storeNames IN [${stores.join(", ")}]`);
    }
  }

  return conditions.join(" AND ");
}

/**
 * Validates a sort string ("field:asc" / "field:desc") against ALLOWED_SORT_FIELDS.
 */
export function validateSortExpression(sort: string): string {
  const parts = sort.split(":");
  if (parts.length !== 2) {
    throw new BadRequestException(
      `Invalid sort format "${sort}". Expected "field:asc" or "field:desc"`,
    );
  }

  const [field, direction] = parts.map((p) => p.trim());
  validateSortFieldAndDirection(field, direction);
  return `${field}:${direction}`;
}

export function validateSortFieldAndDirection(
  field: string,
  direction: string,
): void {
  if (!ALLOWED_SORT_FIELDS.has(field)) {
    throw new BadRequestException(
      `Sort field "${field}" is not allowed. Allowed fields: ${Array.from(ALLOWED_SORT_FIELDS).join(", ")}`,
    );
  }

  if (!ALLOWED_SORT_DIRECTIONS.has(direction)) {
    throw new BadRequestException(
      `Sort direction "${direction}" is not allowed. Allowed directions: asc, desc`,
    );
  }
}

/**
 * Validates comma-separated facet fields against ALLOWED_FACET_FIELDS.
 */
export function validateFacets(facets?: string): string[] {
  if (!facets || facets.trim().length === 0) {
    return ["category", "brand", "storeNames"];
  }

  const parsed = facets
    .split(",")
    .map((f) => f.trim())
    .filter((f) => f.length > 0);

  for (const field of parsed) {
    if (!ALLOWED_FACET_FIELDS.has(field)) {
      throw new BadRequestException(
        `Facet field "${field}" is not allowed. Allowed facets: ${Array.from(ALLOWED_FACET_FIELDS).join(", ")}`,
      );
    }
  }

  return parsed;
}
