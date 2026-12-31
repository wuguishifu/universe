'use client';

import { FilmIcon, Trash2Icon } from 'lucide-react';

import {
  Button,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@libs/web-ui';

import { useClipperUi } from '../providers/clipper-ui-provider';

/** On a cut's page: opens the original it was made from in the editor, and deletes it. */
export function OriginalButtons({
  href,
  openLabel,
  deleteLabel,
  whyNot,
  onDelete,
}: {
  /** The original's editor, or null when it can't be opened now. */
  href: string | null;
  openLabel: string;
  deleteLabel: string;
  /** Why it can't be deleted now, or null when it can. */
  whyNot: string | null;
  onDelete: () => void;
}) {
  const { Link } = useClipperUi();
  const buttons = (
    <div className="flex flex-wrap items-center gap-2">
      {href === null ? (
        <Button variant="outline" size="sm" disabled>
          <FilmIcon />
          {openLabel}
        </Button>
      ) : (
        <Button variant="outline" size="sm" asChild>
          <Link href={href}>
            <FilmIcon />
            {openLabel}
          </Link>
        </Button>
      )}
      {whyNot === null ? (
        <Button variant="outline" size="sm" onClick={onDelete}>
          <Trash2Icon />
          {deleteLabel}
        </Button>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            {/* A disabled button gets no pointer events, so the tooltip hangs off this. */}
            <span tabIndex={0}>
              <Button variant="outline" size="sm" disabled>
                <Trash2Icon />
                {deleteLabel}
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent>{whyNot}</TooltipContent>
        </Tooltip>
      )}
    </div>
  );
  return <TooltipProvider>{buttons}</TooltipProvider>;
}
