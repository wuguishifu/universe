import { expect } from '@libs/photos-library-client';
import type { Album } from '@libs/photos-library-contracts';

import type { Service } from './service';

/** The album with this slug or title, or null if there's none. */
export async function findAlbum(
  service: Service,
  name: string,
): Promise<Album | null> {
  const albums = expect(await service.albums.list(), 200);
  const bySlug = albums.find(({ slug }) => slug === name);
  if (bySlug) return bySlug;
  const [first, ...others] = albums.filter(({ title }) => title === name);
  if (first && others.length > 0) {
    const slugs = [first, ...others].map(({ slug }) => slug).join(', ');
    throw new Error(
      `${others.length + 1} albums are called "${name}". Use a slug: ${slugs}`,
    );
  }
  return first ?? null;
}

export async function createAlbum(
  service: Service,
  title: string,
): Promise<Album> {
  return expect(await service.albums.create({ body: { title } }), 201);
}
