import { ClipperSettingsView } from '@projects/clipper-ui';

/**
 * What Clipper's server does with uploaded clips: the same settings as clipper-web's, saved on the
 * server for the signed-in account.
 */
export function CloudSettings() {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-base font-semibold">Cloud</h2>
        <p className="text-muted-foreground text-sm">
          What Clipper's server does with your uploads. These follow your
          account, on the web too.
        </p>
      </div>
      <ClipperSettingsView />
    </section>
  );
}
