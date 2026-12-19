// No imports, so the spec can run this file on Node's type stripping.

/**
 * Where an upload's original goes in the originals bucket, apart from the imported albums' folders;
 * the upload's ID keeps two phones' IMG_0001.HEIC apart. Starting the upload already cleaned the file name
 * (no slashes, no leading dot). An upload without an album goes under `library` instead of its ID.
 */
export function uploadedOriginalKey({
  albumId,
  uploadId,
  fileName,
}: {
  albumId: string | null;
  uploadId: string;
  fileName: string;
}): string {
  return `.uploads/${albumId ?? 'library'}/${uploadId}/${fileName}`;
}

/**
 * `attachment` with an ASCII fallback name and the real one as RFC 5987 `filename*`, stored on the
 * original: Garage ignores `response-content-disposition`, so downloads rely on the object's own.
 */
export function attachmentDisposition(name: string): string {
  const fallback = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
  const encoded = encodeURIComponent(name).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
