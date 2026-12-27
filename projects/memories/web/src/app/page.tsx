import { redirect } from 'next/navigation';

import { LIBRARY_PATH } from '../modules/library/paths';

/** The app opens on the library. */
export default function Home() {
  redirect(LIBRARY_PATH);
}
