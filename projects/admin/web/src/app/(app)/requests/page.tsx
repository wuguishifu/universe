import type { Metadata } from 'next';
import { Suspense } from 'react';

import { RequestList } from '../../../modules/requests/request-list';

export const metadata: Metadata = { title: 'Requests · Admin' };

export default function RequestsPage() {
  return (
    // It reads the URL's search params, which aren't known when the page is prerendered.
    <Suspense>
      <RequestList />
    </Suspense>
  );
}
