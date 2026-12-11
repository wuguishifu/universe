# clipper-games

The list of games clipper recorders detect, made from Discord's public list of detectable
applications. clipper-service builds it in and serves it at `GET /api/games`.

## How it works

- `nx refresh clipper-games` downloads Discord's list, trims it ([trim.mjs](trim.mjs)) and uploads
  both to the build-assets bucket (see [tools/build-assets](../../../tools/build-assets)) under
  `clipper/games/<date>/`. It points [source.json](source.json) at the trimmed list. Commit
  source.json to ship it.
- `nx fetch clipper-games` downloads the list source.json points at to `games.json`, which is
  gitignored. Builds that use the list depend on it.

The trimmed list is `{ "version": "<date>", "games": [[name, [exe, ...]], ...] }`. Each exe is the
lowercase end of a game's path with `/` separators, like `win64/cs2.exe`: a process is the game when
its path ends with one, starting at a folder. Only Windows executables are kept. Launchers are
dropped, and so are names Discord matches only with certain command-line arguments.

## Commands

```sh
nx refresh clipper-games   # take a new snapshot (needs the infisical CLI, signed in)
nx fetch clipper-games     # download the list builds use
nx test clipper-games
```
