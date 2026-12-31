'use client';

import { useState } from 'react';

import type { ShareOriginal } from '@projects/clipper-contracts';

import {
  deleteOriginalOfCutCopy,
  whyNotDeletable,
} from '../originals/delete-original';
import { DeleteOriginalDialog } from '../originals/original-actions';
import { OriginalButtons } from '../originals/original-buttons';
import { useClipperUi } from '../providers/clipper-ui-provider';

/**
 * Opens the original a cut was made from in the editor, or deletes it, staying on the cut. Apart
 * from keeping the cut: the AI's cut can be worth keeping while its owner still wants another of
 * the same original.
 */
export function OriginalControls({ original }: { original: ShareOriginal }) {
  const { routes } = useClipperUi();
  const [deleting, setDeleting] = useState(false);
  return (
    <>
      <OriginalButtons
        href={routes.original(original.clipId)}
        openLabel="Open original"
        deleteLabel="Delete original"
        whyNot={whyNotDeletable(original.status)}
        onDelete={() => setDeleting(true)}
      />
      <DeleteOriginalDialog
        clipId={original.clipId}
        copy={deleteOriginalOfCutCopy(original.otherCutCount)}
        open={deleting}
        onOpenChange={setDeleting}
      />
    </>
  );
}
