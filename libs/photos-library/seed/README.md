# photos-library-seed

Seed data for a [stack](../../stack) of an app built on the photos library (memories,
janktm): sample photos and videos, and uploads into an album through the app's own routes, as
its web app sends them, so they go through the real processing.

- `makeSampleMedia` makes photos and videos that are all different (an album takes a file only
  once) with ffmpeg; `readFixtures` reads the real files in [`fixtures`](fixtures).
- `photosLibraryClient`, `createAlbum`, `uploadToAlbum` and `waitUntilProcessed` call the
  photos library's routes as a signed-in user.

```sh
nx typecheck photos-library-seed
```
