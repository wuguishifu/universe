/** Where a user's public clips are on this site. */
export function userClipsPath(userId: string): string {
  return `/users/${encodeURIComponent(userId)}/clips`;
}
