import { mediaRedirect } from '../../../../modules/share/load';

/** The cut's video, for link previews (`og:video`): a redirect to a freshly signed URL. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return await mediaRedirect(id, 'video');
}
