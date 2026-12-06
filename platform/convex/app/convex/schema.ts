import { authTables } from '@convex-dev/auth/server';
import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

import { accessTables } from './access/tables';
import { albumTables } from './album/tables';
import { clipperTables } from './clipper/tables';
import { gameTables } from './game/tables';
import { notificationsTables } from './notifications/tables';
import { rubyTables } from './ruby/tables';
import { sapphireTables } from './sapphire/tables';

export default defineSchema({
  ...authTables,
  // Convex Auth's, with what people choose to be shown as. Its indexes are the ones Convex Auth
  // looks users up by.
  users: defineTable({
    ...authTables.users.validator.fields,
    /** Shown on whatever they share, e.g. their in-game name. Never their email. */
    displayName: v.optional(v.string()),
  })
    .index('email', ['email'])
    .index('phone', ['phone']),
  ...accessTables,
  ...albumTables,
  ...clipperTables,
  ...gameTables,
  ...notificationsTables,
  ...rubyTables,
  ...sapphireTables,
});
