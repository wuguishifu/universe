import type { ShareOriginal } from '@projects/clipper-contracts';

/** What the dialog that deletes an original says. */
export type DeleteOriginalCopy = {
  title: string;
  description: string;
  action: string;
};

/** Deleting an original from its editor or the list of them, with the AI cuts it has left. */
export function deleteOriginalCopy(aiCutCount: number): DeleteOriginalCopy {
  const stay =
    aiCutCount > 0
      ? ` The ${aiCutCount === 1 ? 'clip' : `${aiCutCount} clips`} Clipper cut from it ${aiCutCount === 1 ? 'stays' : 'stay'}.`
      : '';
  return {
    title: 'Delete this original?',
    description: `The uploaded recording is deleted from Clips without a cut, so it can't be cut by hand anymore.${stay}`,
    action: 'Delete',
  };
}

/**
 * Deleting it from the page of a cut made from it, which stays, as do the original's other cuts.
 * It says nothing of keeping the cut: a new one stays new.
 */
export function deleteOriginalOfCutCopy(
  otherCutCount: number,
): DeleteOriginalCopy {
  const others =
    otherCutCount === 0
      ? ''
      : otherCutCount === 1
        ? ', and so does the other clip Clipper cut from it'
        : `, and so do the ${otherCutCount} other clips Clipper cut from it`;
  return {
    title: "Delete this clip's original?",
    description: `The full recording this clip was cut from is deleted from Clips, so nothing more can be cut from it. This clip stays${others}.`,
    action: 'Delete original',
  };
}

/** Why an original can't be deleted now (the service would refuse); null when it can. */
export function whyNotDeletable(
  status: ShareOriginal['status'],
): string | null {
  switch (status) {
    case 'ready':
      return null;
    case 'cutting':
      return "The original is being cut. It's deleted once that's done.";
    case 'detecting':
      return "Auto detect is looking at the original. It can be deleted once that's done.";
    // Also any status a newer service has that this app doesn't know.
    default:
      return "Clipper is still going through the original. It can be deleted once that's done.";
  }
}
