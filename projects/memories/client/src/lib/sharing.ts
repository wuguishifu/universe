import type { AlbumMember } from '@projects/memories-contracts';

/** Someone who can use memories (Convex's `memories.people.list`). */
export type Person = { userId: string; name: string; email: string };

export type MemberRow = {
  member: AlbumMember;
  /** Missing for someone whose grant was taken away: they stay a member. */
  person: Person | undefined;
  /** Their name, or what to call them without one. */
  name: string;
  isViewer: boolean;
  /** The owner can remove anyone but themselves. */
  canRemove: boolean;
  /** A member (not the owner) can leave. */
  canLeave: boolean;
};

export type Sharing = {
  isOwner: boolean;
  rows: MemberRow[];
  /** People the owner can still add: everyone who can use memories who isn't a member. */
  addable: Person[];
};

/** Who an album is shared with, as the viewer sees it, for a share screen on any platform. */
export function describeSharing(
  members: readonly AlbumMember[],
  people: readonly Person[],
  viewerId: string | null,
): Sharing {
  const isOwner = members.some(
    (member) => member.userId === viewerId && member.role === 'owner',
  );
  const byId = new Map(people.map((person) => [person.userId, person]));
  const memberIds = new Set(members.map((member) => member.userId));
  return {
    isOwner,
    rows: members.map((member) => {
      const person = byId.get(member.userId);
      const isViewer = member.userId === viewerId;
      return {
        member,
        person,
        name: person?.name ?? 'Someone without access',
        isViewer,
        canRemove: isOwner && member.role !== 'owner',
        canLeave: isViewer && member.role !== 'owner',
      };
    }),
    addable: people.filter((person) => !memberIds.has(person.userId)),
  };
}
