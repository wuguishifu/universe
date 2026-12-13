import { redirect } from 'next/navigation';

/** The albums are the whole app. */
export default function Home() {
  redirect('/albums');
}
