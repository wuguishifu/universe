import { Module } from '@nestjs/common';

import { createOrpcModule } from '@libs/nest-orpc';

import { EnvironmentModule } from '../config/environment';
import { MegaModule } from '../modules/mega/mega.module';

import { AppController } from './app.controller';

@Module({
  imports: [EnvironmentModule, createOrpcModule(), MegaModule],
  controllers: [AppController],
})
export class AppModule {}
