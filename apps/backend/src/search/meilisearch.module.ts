import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { PrismaModule } from "../prisma/prisma.module";
import { MeilisearchService } from "./meilisearch.service";
import { SearchController } from "./search.controller";
import { SearchReindexService } from "./search-reindex.service";

@Module({
  imports: [ConfigModule, PrismaModule],
  providers: [MeilisearchService, SearchReindexService],
  controllers: [SearchController],
  exports: [MeilisearchService, SearchReindexService],
})
export class MeilisearchModule {}
