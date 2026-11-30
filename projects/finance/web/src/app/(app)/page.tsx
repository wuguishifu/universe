import { Suspense } from 'react';

import { loadOverview } from '../../modules/finance-service/call';
import { Overview, OverviewPlaceholder } from '../../modules/overview/overview';

export default function OverviewPage() {
  return (
    <Suspense fallback={<OverviewPlaceholder />}>
      <LoadedOverview />
    </Suspense>
  );
}

async function LoadedOverview() {
  const result = await loadOverview();
  return result.ok ? (
    <Overview overview={result.overview} />
  ) : (
    <OverviewPlaceholder error={result.message} />
  );
}
