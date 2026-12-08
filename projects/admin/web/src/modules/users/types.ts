import type { FunctionReturnType } from 'convex/server';

import type { api } from '@platform/convex-contracts';

type Users = FunctionReturnType<typeof api.access.admin.users>;

export type User = Users['users'][number];
export type AppOption = Users['apps'][number];
export type App = AppOption['app'];
