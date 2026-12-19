import type { ReactNode } from 'react';

import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
  Spinner,
} from '@libs/web-ui';

/** One of the choices in a dialog's `ItemGroup`. */
export function PickRow({
  image,
  icon,
  title,
  description,
  busy = false,
  disabled,
  onPick,
}: {
  /** A picture's URL, or without one, `icon`. */
  image?: string;
  icon: ReactNode;
  title: string;
  description?: string;
  /** While it's the one picked, and something's being done with it. */
  busy?: boolean;
  disabled: boolean;
  onPick: () => void;
}) {
  return (
    <div role="listitem">
      <Item asChild size="sm">
        <button
          type="button"
          disabled={disabled}
          className="cursor-pointer text-left hover:bg-muted disabled:cursor-default disabled:opacity-60"
          onClick={onPick}
        >
          <ItemMedia
            variant="image"
            className="size-11! bg-muted text-muted-foreground *:[svg]:size-5"
          >
            {image ? <img src={image} alt="" className="object-top" /> : icon}
          </ItemMedia>
          <ItemContent className="min-w-0">
            <ItemTitle className="block w-full truncate">{title}</ItemTitle>
            {description && <ItemDescription>{description}</ItemDescription>}
          </ItemContent>
          {busy && (
            <ItemActions>
              <Spinner />
            </ItemActions>
          )}
        </button>
      </Item>
    </div>
  );
}
