# `@libs/photos-library-media`

Reads what a photo or video says about itself, for both a photos library's service
([`@libs/photos-library-core`](../core/README.md)) and its clients. It works on byte ranges, so
neither side has to download a whole file.

## How It Works

- **`readPhotoMetadata`** reads a still's EXIF with exifr: capture time and offset, orientation,
  size, and the Live Photo ID in Apple's MakerNote.
- **`readMovieInfo`** reads a MOV or MP4's `moov` box by hopping box headers with ranged reads:
  duration, size, rotation, HDR, Apple's creation date, and the Live Photo ID in its QuickTime
  metadata.
- **`readContentIdentifier`** gives a file's Live Photo ID, read from its first 256 KB for a still,
  or its `moov` for a MOV. A Live Photo's still and video have the same one, so this is what pairs
  them on upload.
- **`readSidecarDate`** gives when an XMP sidecar says its photo or video was taken. Photo apps export
  these beside files that have no date of their own.
- **`addCaptureDate`** puts when it was taken into a JPEG, PNG, MOV, or MP4 that has no date, without
  touching the picture or video: EXIF for a photo, and the creation time for a movie. A date the file
  has is kept, unless it's an unset clock's (before 1990).

## Commands

- Typecheck: `pnpm nx typecheck photos-library-media`
- Lint: `pnpm nx lint photos-library-media`
- Test: `pnpm nx test photos-library-media`
