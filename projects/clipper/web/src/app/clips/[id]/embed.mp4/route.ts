import { mediaRedirect } from '../../../../modules/share/load';

/**
 * What link previews play (`og:video`): the cut's small embed copy, or the cut itself if it has
 * none. A redirect to a freshly signed URL.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return await mediaRedirect(id, 'embed');
}
