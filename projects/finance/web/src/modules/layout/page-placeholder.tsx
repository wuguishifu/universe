import { Alert, AlertDescription } from '@libs/web-ui';

import { PageHeader } from './page-header';

/**
 * A page while its data loads (`children`, a skeleton), or in place of it if loading failed
 * (`error`).
 */
export function PagePlaceholder({
  title,
  error,
  children,
}: {
  title: string;
  error?: string;
  children?: React.ReactNode;
}) {
  return (
    <>
      <PageHeader title={title} />
      <div className="mx-auto w-full max-w-5xl space-y-6 p-6">
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>
              Couldn&apos;t load this page: {error}
            </AlertDescription>
          </Alert>
        ) : (
          children
        )}
      </div>
    </>
  );
}
