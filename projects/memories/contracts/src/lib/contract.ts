import { oc as base } from '@orpc/contract';

/** Each route's input is `{ params, query, body }`, as it's sent, with only the parts it has. */
export const oc = base.$route({ inputStructure: 'detailed' });
