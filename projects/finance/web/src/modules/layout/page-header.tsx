import { Separator, SidebarTrigger } from '@libs/web-ui';

import { UserMenu } from './user-menu';

/** `children` go at the right end, before the user menu, e.g. page actions. */
export function PageHeader({
  title,
  children,
}: {
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
      <SidebarTrigger className="-ml-1" />
      <Separator
        orientation="vertical"
        className="mr-2 data-[orientation=vertical]:h-4"
      />
      <h1 className="text-sm font-medium">{title}</h1>
      <div className="ml-auto flex items-center gap-2">
        {children}
        <UserMenu />
      </div>
    </header>
  );
}
