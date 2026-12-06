import * as dotenv from "dotenv";
dotenv.config();

import { NestFactory } from "@nestjs/core";
import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { LoggerModule } from "../logger/logger.module";
import { PrismaModule } from "../prisma/prisma.module";
import { MeilisearchModule } from "../search/meilisearch.module";
import { MeilisearchService } from "../search/meilisearch.service";
import {
  DEFAULT_REINDEX_BATCH_SIZE,
  SearchReindexService,
} from "../search/search-reindex.service";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [".env", "../../.env"],
    }),
    LoggerModule,
    PrismaModule,
    MeilisearchModule,
  ],
})
class ReindexCliModule {}

interface CliArgs {
  incremental: boolean;
  since?: Date;
  batchSize: number;
  pruneDeleted: boolean;
}

function parseCliArgs(argv: string[]): CliArgs {
  let incremental = false;
  let since: Date | undefined;
  let batchSize = DEFAULT_REINDEX_BATCH_SIZE;
  let pruneDeleted = true;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === "--incremental") {
      incremental = true;
    } else if (arg === "--no-prune") {
      pruneDeleted = false;
    } else if (arg === "--since" && argv[i + 1]) {
      const parsed = new Date(argv[i + 1]);
      if (Number.isNaN(parsed.getTime())) {
        throw new Error(`Invalid --since date: "${argv[i + 1]}"`);
      }
      since = parsed;
      incremental = true;
      i += 1;
    } else if (arg.startsWith("--since=")) {
      const value = arg.slice("--since=".length);
      const parsed = new Date(value);
      if (Number.isNaN(parsed.getTime())) {
        throw new Error(`Invalid --since date: "${value}"`);
      }
      since = parsed;
      incremental = true;
    } else if (arg === "--batch-size" && argv[i + 1]) {
      const parsed = Number(argv[i + 1]);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`Invalid --batch-size value: "${argv[i + 1]}"`);
      }
      batchSize = parsed;
      i += 1;
    } else if (arg.startsWith("--batch-size=")) {
      const value = arg.slice("--batch-size=".length);
      const parsed = Number(value);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`Invalid --batch-size value: "${value}"`);
      }
      batchSize = parsed;
    }
  }

  if (incremental && !since) {
    since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  }

  return { incremental, since, batchSize, pruneDeleted };
}

async function run(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  const app = await NestFactory.createApplicationContext(ReindexCliModule);

  try {
    const meilisearchService = app.get(MeilisearchService);
    const reindexService = app.get(SearchReindexService);

    await meilisearchService.initializeIndex();
    const result = await reindexService.reindexProducts({
      batchSize: args.batchSize,
      since: args.since,
      pruneDeleted: args.pruneDeleted,
    });

    console.log(JSON.stringify(result, null, 2));
  } finally {
    await app.close();
  }
}

run().catch((error) => {
  console.error(
    `Meilisearch reindex failed: ${
      error instanceof Error ? error.message : String(error)
    }`,
  );
  process.exit(1);
});
