import { Module } from '@nestjs/common';

import { EmbeddingModule } from '../embedding/embedding.module';

import { LiveIndexerService } from './live-indexer.service';
import { StartupService } from './startup.service';
import { WhitelistService } from './whitelist.service';
import { WindowerService } from './windower.service';

@Module({
  imports: [EmbeddingModule],
  providers: [
    WhitelistService,
    LiveIndexerService,
    StartupService,
    WindowerService,
  ],
})
export class IndexingModule {}
