import {
  DownloadIcon,
  ExternalLinkIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import type { Metadata } from 'next';

import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@libs/web-ui';

import { loadClipperReleases } from '../../modules/downloads/load';
import { PrereleaseToggle } from '../../modules/downloads/prerelease-toggle';
import {
  type ClipperRelease,
  formatSize,
  PRERELEASES_PARAM,
  RELEASES_PAGE_URL,
  wantsPrereleases,
} from '../../modules/downloads/releases';
import { AppHeader } from '../../modules/layout/app-header';

export const metadata: Metadata = { title: 'Download Clipper' };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * clipper-desktop's installers, straight from its GitHub releases: the latest version up top, the
 * ones before it below. Only stable releases, unless the switch adds every merge's prerelease.
 */
export default async function DownloadsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const includePrereleases = wantsPrereleases(
    (await searchParams)[PRERELEASES_PARAM],
  );
  return (
    <div className="flex min-h-svh flex-col">
      <AppHeader />
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 p-4 sm:p-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">Download Clipper</h1>
          <p className="text-muted-foreground">
            Clipper keeps the last two minutes of your gameplay and saves them
            as clips, which show up here once they&apos;re uploaded.
          </p>
        </div>
        <PrereleaseToggle checked={includePrereleases} />
        <Releases includePrereleases={includePrereleases} />
      </main>
    </div>
  );
}

async function Releases({
  includePrereleases,
}: {
  includePrereleases: boolean;
}) {
  let releases: ClipperRelease[];
  try {
    releases = await loadClipperReleases(includePrereleases);
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Loading clipper-desktop releases failed', error);
    return (
      <Alert variant="destructive">
        <TriangleAlertIcon />
        <AlertTitle>Couldn&apos;t load the downloads</AlertTitle>
        <AlertDescription>
          <p>
            Try again in a few minutes, or get Clipper from{' '}
            <a href={RELEASES_PAGE_URL} target="_blank" rel="noreferrer">
              its releases on GitHub
            </a>
            .
          </p>
        </AlertDescription>
      </Alert>
    );
  }

  const [latest, ...previous] = releases;
  if (!latest) {
    return (
      <Empty className="border">
        <EmptyHeader>
          {includePrereleases ? (
            <>
              <EmptyTitle>No releases yet</EmptyTitle>
              <EmptyDescription>
                Clipper hasn&apos;t been released yet.
              </EmptyDescription>
            </>
          ) : (
            <>
              <EmptyTitle>No stable release yet</EmptyTitle>
              <EmptyDescription>
                Turn on <strong>Show prereleases</strong> to get the latest
                build.
              </EmptyDescription>
            </>
          )}
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <>
      <LatestRelease release={latest} />
      {previous.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-medium text-muted-foreground">
            Previous versions
          </h2>
          <ItemGroup className="gap-2">
            {previous.map((release) => (
              <PreviousRelease key={release.version} release={release} />
            ))}
          </ItemGroup>
        </section>
      )}
      <a
        href={RELEASES_PAGE_URL}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 self-start text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        All releases on GitHub
        <ExternalLinkIcon className="size-3.5" />
      </a>
    </>
  );
}

function LatestRelease({ release }: { release: ClipperRelease }) {
  return (
    <Card className="ring-2 ring-primary">
      <CardHeader>
        <div className="flex items-center gap-2">
          <CardTitle className="text-xl">Clipper {release.version}</CardTitle>
          <Badge>Latest</Badge>
          {release.prerelease && <PrereleaseBadge />}
        </div>
        <CardDescription>
          <ReleaseDate release={release} />
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {release.assets.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            This release has no downloads.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {release.assets.map((asset) => (
              <Button key={asset.url} size="lg" asChild>
                <a href={asset.url} download={asset.name} title={asset.name}>
                  <DownloadIcon />
                  Download · {asset.label}
                  <span className="opacity-70">({formatSize(asset.size)})</span>
                </a>
              </Button>
            ))}
          </div>
        )}
        <a
          href={release.url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 self-start text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          View on GitHub
          <ExternalLinkIcon className="size-3.5" />
        </a>
      </CardContent>
    </Card>
  );
}

function PreviousRelease({ release }: { release: ClipperRelease }) {
  return (
    <Item variant="outline" size="sm">
      <ItemContent>
        <ItemTitle>
          {release.version}
          {release.prerelease && <PrereleaseBadge />}
        </ItemTitle>
        <ItemDescription>
          <ReleaseDate release={release} />
        </ItemDescription>
      </ItemContent>
      <ItemActions className="flex-wrap">
        {release.assets.map((asset) => (
          <Button key={asset.url} variant="outline" size="sm" asChild>
            <a href={asset.url} download={asset.name} title={asset.name}>
              <DownloadIcon />
              {asset.label}
            </a>
          </Button>
        ))}
      </ItemActions>
    </Item>
  );
}

function PrereleaseBadge() {
  return <Badge variant="outline">Prerelease</Badge>;
}

function ReleaseDate({ release }: { release: ClipperRelease }) {
  if (!release.publishedAt) return null;
  return (
    <time dateTime={release.publishedAt}>
      Released{' '}
      {new Date(release.publishedAt).toLocaleDateString('en-US', {
        dateStyle: 'medium',
        timeZone: 'UTC',
      })}
    </time>
  );
}
