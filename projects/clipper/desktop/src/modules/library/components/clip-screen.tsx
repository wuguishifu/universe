import { openUrl } from '@tauri-apps/plugin-opener';
import { ExternalLink } from 'lucide-react';
import { useLocation, useNavigate, useParams } from 'react-router';

import {
  Button,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@libs/web-ui';
import { Clip, LocalClip, sharePath, useShare } from '@projects/clipper-ui';

import { useWebUrl } from '../lib/clipper-providers';

import { BackButton } from './library-screen';

/**
 * A cut from the library: its video and, since it's the user's, what they can change. With
 * `local`, a cut made on this PC, by its ID here.
 */
export function ClipScreen({ local = false }: { local?: boolean }) {
  const { cutId = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  // Back to the library as it was (its filters and page), or to its start when this was opened
  // some other way.
  const back = () => {
    if (location.key !== 'default') void navigate(-1);
    else void navigate('/library');
  };

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-5xl flex-col gap-4 p-8">
      <div className="flex items-center justify-between gap-2">
        <BackButton to={back} />
        {!local && <OpenInBrowser cutId={cutId} />}
      </div>
      {local ? (
        <LocalClip id={cutId} />
      ) : (
        <Clip
          cutId={cutId}
          notFound={
            <Empty className="min-h-[60svh]">
              <EmptyHeader>
                <EmptyTitle>This clip is gone</EmptyTitle>
                <EmptyDescription>
                  It isn&apos;t yours, or it doesn&apos;t exist anymore.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          }
        />
      )}
    </main>
  );
}

/** Opens the cut's share page on clipper-web, once it's loaded and this build knows where that is. */
function OpenInBrowser({ cutId }: { cutId: string }) {
  const webUrl = useWebUrl();
  const share = useShare(cutId);
  if (!webUrl || !share.data) return null;
  const url = `${webUrl}${sharePath(cutId, share.data.visibilityVersion)}`;
  return (
    <Button variant="outline" size="sm" onClick={() => void openUrl(url)}>
      <ExternalLink aria-hidden />
      Open in browser
    </Button>
  );
}
