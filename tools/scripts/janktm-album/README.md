# janktm-album

## backfill-checksums

Gives album items from before uploads were checksummed a `checksumCrc64nvme`, so that a new upload
of the same file is found to be a duplicate (see `album/uploads.ts`'s `addItem`). Each item gets
its checksum from one of two places:

- An uploaded item whose backup is done already has its backup's checksum in Convex, so no lookup
  is needed.
- Anything else, which is mostly the imported albums, gets the CRC64NVME from a HEAD of its copy
  in the backup store. A HEAD works on Deep Archive objects without restoring them.

```sh
# try 100 without saving, then save those 100
node tools/scripts/janktm-album/backfill-checksums.mjs --bucket <backup bucket> --limit 100 --dry-run
node tools/scripts/janktm-album/backfill-checksums.mjs --bucket <backup bucket> --limit 100

# the rest, with every item it couldn't fill in written out
node tools/scripts/janktm-album/backfill-checksums.mjs --bucket <backup bucket> --report backfill.json
```

- **Keys:** a copy's key is the item's `original.key`, unchanged. For example:
  `2022-06-12 GRADUATION!/Bo's Uploads/IMG_5974.HEIC`. Use `--key-prefix` if the copies sit under
  a prefix, for example a leading `/`. If the key isn't there, the script also tries its
  other Unicode normalization (NFC or NFD), because macOS lists names decomposed.
- **Safe to rerun:** a checksum is only saved for an item that has none yet, and only if the copy
  is the size of the item's original. A rerun picks up whatever is left.
- **What's left alone:** items that are already in their album more than once are reported, but
  they stay as they are (still listed, not marked as duplicates). Only new uploads are checked
  against them.
- **What it reports:** problems are counted and a few examples printed, and `--report` writes all
  of them:
  - not in the store
  - a size mismatch
  - a copy without a CRC64NVME
  - forbidden: without `s3:ListBucket`, S3 answers a missing key with 403 rather than 404, so a
    forbidden result can also mean the key isn't there.

The AWS keys need `s3:GetObject` and `s3:ListBucket` on the bucket. `CONVEX_URL`,
`JANKTM_CONVEX_SECRET` and `BACKUP_S3_REGION`, `BACKUP_S3_ACCESS_KEY_ID` and
`BACKUP_S3_SECRET_ACCESS_KEY` come from this folder's `.env.local` (`nx setup environment`), which
holds development values. Anything set in the shell overrides it, so for production:

```sh
CONVEX_URL=https://<prod>.convex.cloud JANKTM_CONVEX_SECRET=... \
  node tools/scripts/janktm-album/backfill-checksums.mjs --bucket <backup bucket> --limit 100 --dry-run
```

`BACKUP_S3_ENDPOINT` (with `BACKUP_S3_FORCE_PATH_STYLE=true`) points it at another S3 store, for
example a local Garage.
