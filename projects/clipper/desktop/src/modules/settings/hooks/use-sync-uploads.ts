import { useEffect } from 'react';

import { useClipperSettings } from '@projects/clipper-ui';

import { useAppDispatch } from '../../store';
import { setUploadsEnabled } from '../store/settings-slice';

/**
 * Keeps this PC's copy of Upload clips, which Rust reads, the same as the signed-in account's: when
 * it loads (after a sign-in, say, or a change saved from another PC), and as it's changed in Cloud
 * settings, which shows the change at once and undoes it if the service refuses it. Signed out, the
 * last copy stays.
 */
export function useSyncUploads() {
  const dispatch = useAppDispatch();
  const uploads = useClipperSettings().data?.uploads;
  useEffect(() => {
    if (uploads !== undefined) dispatch(setUploadsEnabled(uploads));
  }, [dispatch, uploads]);
}
