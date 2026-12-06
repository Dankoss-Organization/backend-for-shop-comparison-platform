import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  Max,
  Min,
} from "class-validator";

export class ReindexSearchDto {
  @ApiPropertyOptional({
    description: 'Reindex mode: "full" indexes all products, "incremental" indexes products updated since `since` (default: last 24h)',
    enum: ["full", "incremental"],
    default: "full",
  })
  @IsOptional()
  @IsIn(["full", "incremental"])
  mode?: "full" | "incremental";

  @ApiPropertyOptional({
    description: "ISO-8601 timestamp for incremental reindexing by updatedAt",
    example: "2026-12-05T00:00:00.000Z",
  })
  @IsOptional()
  @IsDateString()
  since?: string;

  @ApiPropertyOptional({
    description: "Number of products fetched and sent per Meilisearch addDocuments batch",
    default: 1000,
    minimum: 1,
    maximum: 5000,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5000)
  batchSize?: number;

  @ApiPropertyOptional({
    description: "Remove documents from Meilisearch that no longer exist in PostgreSQL",
    default: true,
  })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  pruneDeleted?: boolean;
}
