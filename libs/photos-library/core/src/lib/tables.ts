import { Inject, Injectable } from '@nestjs/common';
import { pgSchema } from 'drizzle-orm/pg-core';

import {
  createPhotosLibrarySchema,
  type PhotosLibrarySchema,
} from '@libs/photos-library-db-schema';

import { baseColumns } from './base-columns';
import { PHOTOS_LIBRARY_OPTIONS, type PhotosLibraryOptions } from './config';

/** Never queried: what the tables have without a project's extra columns. */
const reference = createPhotosLibrarySchema(
  pgSchema('photos_library_reference'),
);

/**
 * The library's tables, for the stores. Its schema is any `createPhotosLibrarySchema` made, so its
 * tables can have extra columns (an embedding, say) that the stores don't know about.
 */
@Injectable()
export class LibraryTables {
  public readonly schemaName: string;
  public readonly albums: PhotosLibrarySchema['albums'];
  public readonly items: PhotosLibrarySchema['items'];
  public readonly albumItems: PhotosLibrarySchema['albumItems'];
  public readonly derivatives: PhotosLibrarySchema['derivatives'];
  public readonly itemJobs: PhotosLibrarySchema['itemJobs'];
  public readonly itemBackups: PhotosLibrarySchema['itemBackups'];
  public readonly pendingDeletes: PhotosLibrarySchema['pendingDeletes'];
  public readonly uploads: PhotosLibrarySchema['uploads'];
  public readonly itemStatus: PhotosLibrarySchema['itemStatus'];

  /**
   * Each table's own columns, without extra ones, for whole-row selects and `returning`: a plain
   * `select()` reads every column, extra ones too, though its type doesn't show them.
   */
  public readonly columns: {
    albums: PhotosLibrarySchema['albums']['_']['columns'];
    items: PhotosLibrarySchema['items']['_']['columns'];
    derivatives: PhotosLibrarySchema['derivatives']['_']['columns'];
    itemJobs: PhotosLibrarySchema['itemJobs']['_']['columns'];
    itemBackups: PhotosLibrarySchema['itemBackups']['_']['columns'];
    pendingDeletes: PhotosLibrarySchema['pendingDeletes']['_']['columns'];
    uploads: PhotosLibrarySchema['uploads']['_']['columns'];
  };

  constructor(
    @Inject(PHOTOS_LIBRARY_OPTIONS) { schema }: PhotosLibraryOptions,
  ) {
    this.schemaName = schema.schema.schemaName;
    this.albums = schema.albums;
    this.items = schema.items;
    this.albumItems = schema.albumItems;
    this.derivatives = schema.derivatives;
    this.itemJobs = schema.itemJobs;
    this.itemBackups = schema.itemBackups;
    this.pendingDeletes = schema.pendingDeletes;
    this.uploads = schema.uploads;
    this.itemStatus = schema.itemStatus;
    this.columns = {
      albums: baseColumns(schema.albums, reference.albums),
      items: baseColumns(schema.items, reference.items),
      derivatives: baseColumns(schema.derivatives, reference.derivatives),
      itemJobs: baseColumns(schema.itemJobs, reference.itemJobs),
      itemBackups: baseColumns(schema.itemBackups, reference.itemBackups),
      pendingDeletes: baseColumns(
        schema.pendingDeletes,
        reference.pendingDeletes,
      ),
      uploads: baseColumns(schema.uploads, reference.uploads),
    };
  }
}
