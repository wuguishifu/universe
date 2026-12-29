import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';

import { TrackingService } from '@platform/analytics-client-nest';
import { AUTO_KEEP_DAYS } from '@projects/clipper-contracts';

import { CutBackupsStore } from '../../store/cut-backups.store';
import { type CutFacts, CutsStore } from '../../store/cuts.store';
import { messageOf } from '../common/message-of';

import { CutBackupsService } from './cut-backups.service';
import { batchSize, cutProperties, DAY_MS } from './keep-rules';

/**
 * What follows a cut being made, kept or deleted: its analytics event and its backup. The AI is
 * sometimes wrong, so its cuts are only backed up once they're kept: by their owner, or by time.
 */
@Injectable()
export class KeepService {
  private readonly logger = new Logger(KeepService.name);

  constructor(
    private readonly cuts: CutsStore,
    private readonly backupsStore: CutBackupsStore,
    private readonly backups: CutBackupsService,
    private readonly trackingService: TrackingService,
  ) {}

  /** For cuts just saved. One made by hand is kept from the start, so it's backed up now. */
  async created(cutIds: string[]): Promise<void> {
    for (const cut of await this.track('clipper_cut-created', cutIds)) {
      if (cut.keptBy !== null) await this.backups.backUp(cut.cutId);
    }
  }

  /** For cuts just kept. */
  async kept(cutIds: string[]): Promise<void> {
    await this.track('clipper_cut-kept', cutIds);
    for (const cutId of cutIds) await this.backups.backUp(cutId);
  }

  /** For a cut just deleted, with what was known about it before. */
  async deleted(
    cutId: string,
    facts: CutFacts[],
    { hasBackup }: { hasBackup: boolean },
  ): Promise<void> {
    this.send('clipper_cut-deleted', facts);
    if (hasBackup) await this.backups.deleteBackup(cutId);
  }

  /**
   * Keeps the cuts nobody has decided on in time, then queues the backups and deletes that are
   * missing: that couldn't be queued, whose jobs were lost, or that failed over a day ago. Safe on
   * every replica at once, since each cut is kept and each job is claimed once.
   */
  @Interval(60 * 60 * 1000)
  async keepUp(): Promise<void> {
    const now = new Date();
    try {
      const kept = await this.cuts.keepDue(
        new Date(now.getTime() - AUTO_KEEP_DAYS * DAY_MS),
      );
      if (kept.length > 0) {
        this.logger.log(`Kept ${kept.length} cut(s) nobody decided on`);
        await this.track('clipper_cut-kept', kept);
      }
      const last = await this.backupsStore.lastResults();
      const { toBackUp, toDelete } = await this.backupsStore.due({
        backups: batchSize(last.backups, now),
        deletes: batchSize(last.deletes, now),
      });
      for (const cutId of toDelete) await this.backups.deleteBackup(cutId);
      for (const cutId of toBackUp) await this.backups.backUp(cutId);
      if (toBackUp.length + toDelete.length > 0) {
        this.logger.log(
          `Queued ${toBackUp.length} backup(s) and ${toDelete.length} delete(s) that were missing`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Couldn't keep cuts or queue their backups: ${messageOf(error)}`,
      );
    }
  }

  /** Never throws: the cuts are as they should be, whatever analytics is told. */
  private async track(name: string, cutIds: string[]): Promise<CutFacts[]> {
    try {
      const facts = await this.cuts.facts(cutIds);
      this.send(name, facts);
      return facts;
    } catch (error) {
      this.logger.error(`Couldn't track ${name}: ${messageOf(error)}`);
      return [];
    }
  }

  private send(name: string, facts: CutFacts[]): void {
    const now = new Date();
    for (const cut of facts) {
      this.trackingService.trackEvent({
        name,
        properties: cutProperties(cut, now),
      });
    }
  }
}
