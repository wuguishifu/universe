'use client';

import { CheckIcon, SparklesIcon } from 'lucide-react';

import {
  Button,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
  Spinner,
} from '@libs/web-ui';

import { formatAutoKeep } from '../../format';

import { DeleteCutButton } from './delete-cut-button';
import { useKeepCut } from './queries';

/** Asks a new cut's owner whether to keep or delete it, and says when it's kept without them. */
export function KeepNote({
  cutId,
  title,
  autoKeepAt,
  loadedAt,
}: {
  cutId: string;
  title: string;
  autoKeepAt: string;
  /** When the cut was loaded, which the days left are counted from. */
  loadedAt: number;
}) {
  const keep = useKeepCut(cutId);
  return (
    <Item variant="outline" size="sm">
      <ItemMedia variant="icon">
        <SparklesIcon />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>New clip, found by AI</ItemTitle>
        <ItemDescription>
          {formatAutoKeep(autoKeepAt, loadedAt)}
        </ItemDescription>
        {keep.error && (
          <p className="text-sm text-destructive">{keep.error.message}</p>
        )}
      </ItemContent>
      <ItemActions>
        <Button
          size="sm"
          disabled={keep.isPending}
          onClick={() => keep.mutate()}
        >
          {keep.isPending ? <Spinner /> : <CheckIcon />}
          Keep
        </Button>
        <DeleteCutButton cutId={cutId} title={title} />
      </ItemActions>
    </Item>
  );
}
