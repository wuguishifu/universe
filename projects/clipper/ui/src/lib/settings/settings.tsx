'use client';

import { cn } from 'cn';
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
  useClipperSettings,
  useUpdateClipperSettings,
} from '@projects/clipper-client';
import {
  CUT_VISIBILITIES,
  type CutVisibility,
  cutVisibilitySchema,
} from '@projects/clipper-contracts';

import { ServiceErrorState } from '../service/service-error-state';

/**
 * The signed-in user's clipper settings, saved on clipper-service: whether clipper-desktop uploads
 * clips as they're saved (clipper-desktop keeps its own copy in step), whether uploads are cut into
 * clips with AI (greyed out without uploads), whether new cuts are indexed for search, and what new cuts start as. Each saves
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
  const { uploads, aiClips, indexing, defaultCutVisibility } = settings.data;

  return (
    <div className="flex flex-col gap-3">
      {update.isError && (
        <Alert variant="destructive">
          <AlertTitle>Couldn&apos;t save that</AlertTitle>
          <AlertDescription>{update.error.message}</AlertDescription>
        </Alert>
      )}
      <SettingRow
        label="Upload clips"
        description="If this is enabled, every time you clip your game the original file will be uploaded to clips.wuguishifu.dev and deleted from your filesystem as soon as your game is closed. You can edit (and download) it as soon as it finishes uploading. If this is disabled, the original files will be saved to your filesystem only. While in the Clipper desktop app, you will be able to edit and upload clips."
      >
        {(id) => (
          <Switch
            id={id}
            checked={uploads}
            onCheckedChange={(on) => update.mutate({ uploads: on })}
          />
        )}
      </SettingRow>
      <SettingRow
        label="Find clips with AI"
        description={
          uploads
            ? 'When enabled, every time you upload an uncropped clip, Clipper will watch the clip and extract the moments it thinks are worth posting. These are automatically published to your profile, but can be deleted at any time from your gallery. Crops made by AI will not affect the original file, and you will still be able to go in later and manually crop it.'
            : 'When enabled, every time you upload an uncropped clip, Clipper will watch the clip and extract the moments it thinks are worth posting. These are automatically published to your profile, but can be deleted at any time from your gallery. Crops made by AI will not affect the original file, and you will still be able to go in later and manually crop it. Turn on "Upload clips" to use this.'
        }
        disabled={!uploads}
      >
        {(id) => (
          <Switch
            id={id}
            // Off while uploads are, whatever's saved: the pipeline skips AI clips without them.
            checked={uploads && aiClips}
            disabled={!uploads}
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
  disabled = false,
  children,
}: {
  label: string;
  description: string;
  /** Greys the row out; the control should be disabled too. */
  disabled?: boolean;
  /** The control, given the ID its label points at. */
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div
      className={cn(
        'flex items-start gap-4 rounded-lg border bg-card p-4',
        disabled && 'opacity-50',
      )}
      aria-disabled={disabled || undefined}
    >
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
      {[0, 1, 2, 3].map((row) => (
        <Skeleton key={row} className="h-20 w-full rounded-lg" />
      ))}
    </div>
  );
}
