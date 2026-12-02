import { Module } from '@nestjs/common';

import { EmbeddingModule } from '../embedding/embedding.module';

import { LiveIndexerService } from './live-indexer.service';
import { StartupService } from './startup.service';
import { WhitelistService } from './whitelist.service';

@Module({
  imports: [EmbeddingModule],
  providers: [WhitelistService, LiveIndexerService, StartupService],
})
export class IndexingModule {}
