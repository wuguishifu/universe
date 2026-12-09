import { useLocation, useNavigate, useParams } from 'react-router';

import { LocalOriginalEditor, OriginalEditor } from '@projects/clipper-ui';

import { BackButton } from './library-screen';

/**
 * An original's editor, from the list of originals or a recent recording on the home screen: an
 * uploaded one by its clip ID, or (`local`) one on this PC by its ID here.
 */
export function OriginalScreen({ local = false }: { local?: boolean }) {
  const { clipId = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  // Back to wherever it was opened from, or to the originals when it was opened some other way.
  const back = () => {
    if (location.key !== 'default') void navigate(-1);
    else void navigate('/originals');
  };
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-4 p-8">
      <BackButton to={back} />
      {local ? (
        <LocalOriginalEditor id={clipId} />
      ) : (
        <OriginalEditor clipId={clipId} />
      )}
    </main>
  );
}
