import { useLocation, useNavigate, useParams } from 'react-router';

import { OriginalEditor } from '@projects/clipper-ui';

import { BackButton } from './library-screen';

/** An original's editor, from the list of originals or a recent recording on the home screen. */
export function OriginalScreen() {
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
      <OriginalEditor clipId={clipId} />
    </main>
  );
}
