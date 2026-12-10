'use client';

import { type ReactNode, useId } from 'react';

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Switch,
} from '@libs/web-ui';
import {
  CUT_VISIBILITIES,
  type CutVisibility,
  cutVisibilitySchema,
} from '@projects/clipper-contracts';

import { ServiceErrorState } from '../service/service-error-state';

import { useClipperSettings, useUpdateClipperSettings } from './queries';

/**
 * The signed-in user's clipper settings, saved on clipper-service: whether uploads are cut into
 * clips with AI, whether new cuts are indexed for search, and what new cuts start as. Each saves
 * as it's changed.
 */
export function ClipperSettingsView() {
  const settings = useClipperSettings();
  const update = useUpdateClipperSettings();

  if (settings.isPending) return <ClipperSettingsSkeleton />;
  if (settings.isError) {
    return (
      <ServiceErrorState
        error={settings.error}
        title="Couldn't load your settings"
        onRetry={() => void settings.refetch()}
      />
    );
  }
  const { aiClips, indexing, defaultCutVisibility } = settings.data;

  return (
    <div className="flex flex-col gap-3">
      {update.isError && (
        <Alert variant="destructive">
          <AlertTitle>Couldn&apos;t save that</AlertTitle>
          <AlertDescription>{update.error.message}</AlertDescription>
        </Alert>
      )}
      <SettingRow
        label="Find clips with AI"
        description="When enabled, every time you upload an uncropped clip, Clipper will watch the clip and extract the moments it thinks are worth posting. These are automatically published to your profile, but can be deleted at any time from your gallery. Crops made by AI will not affect the original file, and you will still be able to go in later and manually crop it."
      >
        {(id) => (
          <Switch
            id={id}
            checked={aiClips}
            onCheckedChange={(on) => update.mutate({ aiClips: on })}
          />
        )}
      </SettingRow>
      <SettingRow
        label="Index clips for search"
        description="When enabled, newly cropped clips will be transcribed so you can search them by what's said and what happens. Changing this setting will not affect existing clips."
      >
        {(id) => (
          <Switch
            id={id}
            checked={indexing}
            onCheckedChange={(on) => update.mutate({ indexing: on })}
          />
        )}
      </SettingRow>
      <SettingRow
        label="Default clip visibility"
        description="Public clips can be shared and viewed by other people. Private ones cannot be shared and can only be viewed by you."
      >
        {(id) => (
          <Select
            value={defaultCutVisibility}
            onValueChange={(value) => {
              const visibility = cutVisibilitySchema.safeParse(value);
              if (visibility.success) {
                update.mutate({ defaultCutVisibility: visibility.data });
              }
            }}
          >
            <SelectTrigger id={id} className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CUT_VISIBILITIES.map((visibility) => (
                <SelectItem key={visibility} value={visibility}>
                  {VISIBILITY_LABELS[visibility]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </SettingRow>
    </div>
  );
}

const VISIBILITY_LABELS: Record<CutVisibility, string> = {
  private: 'Private',
  public: 'Anyone with the link',
};

function SettingRow({
  label,
  description,
  children,
}: {
  label: string;
  description: string;
  /** The control, given the ID its label points at. */
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-4 rounded-lg border bg-card p-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <div className="mt-0.5 shrink-0">{children(id)}</div>
    </div>
  );
}

export function ClipperSettingsSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      {[0, 1, 2].map((row) => (
        <Skeleton key={row} className="h-20 w-full rounded-lg" />
      ))}
    </div>
  );
}
