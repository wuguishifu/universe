'use client';

import { EllipsisIcon, ImagesIcon, InboxIcon, PlusIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';

import { FloatingButton, useUploadPicker } from '@libs/photos-library-web';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@libs/web-ui';

import { libraryHref, type LibraryView } from './paths';

const VIEWS = [
  { view: 'all', label: 'All items', Icon: ImagesIcon },
  { view: 'unfiled', label: 'Not in an album', Icon: InboxIcon },
] as const;

/** The library's menu, as in the phone app: adding photos, and what to show. */
export function LibraryMenu({ view }: { view: LibraryView }) {
  const router = useRouter();
  const { open, input } = useUploadPicker(null);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <FloatingButton aria-label="Library options" className="w-10 px-0">
            <EllipsisIcon />
          </FloatingButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side="top"
          align="end"
          sideOffset={8}
          className="w-52"
        >
          <DropdownMenuItem onSelect={open}>
            <PlusIcon />
            Add photos
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuRadioGroup
            value={view}
            onValueChange={(value) => {
              const next = VIEWS.find((option) => option.view === value);
              if (next) router.push(libraryHref(next.view));
            }}
          >
            {VIEWS.map(({ view: value, label, Icon }) => (
              <DropdownMenuRadioItem key={value} value={value}>
                <Icon />
                {label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {input}
    </>
  );
}
