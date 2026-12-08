import { formatDate } from '../format';

import type { User } from './types';

/** Where someone is with their account, e.g. "Invited Mar 3, 2026 · not signed up yet". */
export function describeAccount(user: User): string {
  switch (user.account) {
    case 'none':
      return user.invitedAt === null
        ? 'Not signed up'
        : `Invited ${formatDate(user.invitedAt)} · not signed up yet`;
    case 'unverified':
      return `Email not verified · joined ${formatDate(user.joinedAt ?? 0)}`;
    case 'verified':
      return `Joined ${formatDate(user.joinedAt ?? 0)}`;
  }
}
