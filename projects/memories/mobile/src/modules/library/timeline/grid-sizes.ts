import type { GridSizes } from '@libs/photos-library-client';

/** How wide a square is, about: 3 to a row upright, and more on its side. */
const TILE_TARGET = 130;

export const GRID_SIZES: GridSizes = {
  gap: 2,
  headingHeight: 56,
  firstHeadingHeight: 40,
  columnsFor: (width) => Math.max(3, Math.round(width / TILE_TARGET)),
};
