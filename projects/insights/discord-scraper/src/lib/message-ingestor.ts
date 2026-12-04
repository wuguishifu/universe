import { extractImages, IMAGE_EXTRACTOR_VERSION } from './images';
import {
  type InsightsStore,
  type MessageInput,
  type StoredMessage,
} from './insights-store';
import {
  type ConversationRef,
  type DiscordMessage,
  isStoredMessage,
  mapDiscordMessage,
} from './messages';
import { type NameDirectory } from './name-directory';
import { NORMALIZER_VERSION, toEmbedText } from './normalize';

/** How many rows `renormalize` rewrites at a time. */
const RENORMALIZE_BATCH = 500;
/** How many messages `reextractImages` redoes at a time. */
const REEXTRACT_BATCH = 500;

/**
 * Turns Discord messages into insights.messages rows, with their embed_text, and stores them. The
 * live bot, its catch-up and the backfill all store messages through here, so they agree.
 */
export class MessageIngestor {
  constructor(
    private readonly store: InsightsStore,
    private readonly names: NameDirectory,
  ) {}

  /**
   * Stores the messages worth keeping (see STORED_MESSAGE_TYPES) from one conversation. Storing a
   * message again updates it.
   */
  async ingest(
    messages: DiscordMessage[],
    conversation: ConversationRef,
  ): Promise<StoredMessage[]> {
    // One row per message: Postgres can't update a row twice in one upsert.
    const unique = [
      ...new Map(
        messages
          .filter(isStoredMessage)
          .map((message) => [message.id, message]),
      ).values(),
    ];
    if (unique.length === 0) return [];

    const [names, authors] = await Promise.all([
      this.names.namesFor(conversation.containerId, unique),
      this.store.findAuthors(
        conversation.containerId,
        unique.map((message) => message.author.id),
      ),
    ]);

    const inputs: MessageInput[] = unique.map((message) => {
      const mapped = mapDiscordMessage(
        message,
        conversation,
        authors.get(message.author.id),
      );
      const embed = toEmbedText(mapped.content, names, {
        authorIsBot: mapped.authorIsBot,
      });
      return {
        ...mapped,
        embedText: embed?.embedText ?? null,
        embedTextHash: embed?.embedTextHash ?? null,
        normalizerVersion: NORMALIZER_VERSION,
        // Bots' messages aren't searched, their images included.
        images: mapped.authorIsBot ? [] : extractImages(message),
        imageExtractorVersion: IMAGE_EXTRACTOR_VERSION,
      };
    });
    return this.store.upsertMessages(inputs);
  }

  /**
   * Rewrites embed_text for every message an older normalizer wrote. The sweep then re-embeds the
   * ones whose text changed.
   */
  async renormalize(): Promise<number> {
    let total = 0;
    for (;;) {
      const rows = await this.store.findStaleNormalized(
        NORMALIZER_VERSION,
        RENORMALIZE_BATCH,
      );
      if (rows.length === 0) return total;

      const byContainer = new Map<string, typeof rows>();
      for (const row of rows) {
        const group = byContainer.get(row.containerId) ?? [];
        group.push(row);
        byContainer.set(row.containerId, group);
      }
      const updates = [];
      for (const [containerId, group] of byContainer) {
        const names = await this.names.namesFor(containerId, group);
        for (const row of group) {
          const embed = toEmbedText(row.content, names, {
            authorIsBot: row.authorIsBot,
          });
          updates.push({
            id: row.id,
            embedText: embed?.embedText ?? null,
            embedTextHash: embed?.embedTextHash ?? null,
            normalizerVersion: NORMALIZER_VERSION,
          });
        }
      }
      await this.store.updateEmbedText(updates);
      total += rows.length;
    }
  }

  /**
   * Redoes the insights.images rows of every message an older image extractor (or none) read,
   * from its stored `raw`. The bot copies and embeds the images this finds. Returns how many
   * messages it read.
   */
  async reextractImages(): Promise<number> {
    let total = 0;
    for (;;) {
      const rows = await this.store.findStaleImageExtraction(
        IMAGE_EXTRACTOR_VERSION,
        REEXTRACT_BATCH,
      );
      if (rows.length === 0) return total;
      await this.store.updateImages(
        rows.map((row) => ({
          id: row.id,
          sourceMessageId: row.sourceMessageId,
          images: row.authorIsBot ? [] : extractImages(row),
        })),
        IMAGE_EXTRACTOR_VERSION,
      );
      total += rows.length;
    }
  }
}
