import { Suspense } from 'react';

import { loadHistory, loadOverview } from '../../modules/finance-service/call';
import { Overview, OverviewPlaceholder } from '../../modules/overview/overview';

export default function OverviewPage() {
  return (
    <Suspense fallback={<OverviewPlaceholder />}>
      <LoadedOverview />
    </Suspense>
  );
}

async function LoadedOverview() {
  const [overview, history] = await Promise.all([
    loadOverview(),
    loadHistory(),
  ]);
  if (!overview.ok) return <OverviewPlaceholder error={overview.message} />;
  if (!history.ok) return <OverviewPlaceholder error={history.message} />;
  return (
    <Overview
      overview={overview.overview}
      history={history.history}
      renderedAt={Date.now()}
    />
  );
}
