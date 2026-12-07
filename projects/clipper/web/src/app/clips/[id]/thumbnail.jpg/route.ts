import { mediaRedirect } from '../../../../modules/share/load';

/** The cut's thumbnail, for link previews (`og:image`): a redirect to a freshly signed URL. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return await mediaRedirect(id, 'thumbnail');
}
