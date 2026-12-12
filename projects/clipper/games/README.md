# clipper-games

The list of games clipper recorders detect, made from Discord's public list of detectable
applications. clipper-service builds it in and serves it at `GET /api/games`.

## How it works

- `nx refresh clipper-games` downloads Discord's list, trims it ([trim.mjs](trim.mjs)) and uploads
  it, the trimmed list and the games' icons to the build-assets bucket (see
  [tools/build-assets](../../../tools/build-assets)) under `clipper/games/<date>/`. It points
  [source.json](source.json) at the trimmed list and [icons.source.json](icons.source.json) at the
  icons. Commit both to ship them.
- `nx fetch clipper-games` downloads what they point at to `games.json` and `icons.json`, which are
  gitignored. Builds that use the list depend on it.

The trimmed list is `{ "version": "<date>", "games": [[name, [exe, ...]], ...] }`. Each exe is the
lowercase end of a game's path with `/` separators, like `win64/cs2.exe`: a process is the game when
its path ends with one, starting at a folder. Only Windows executables are kept. Launchers are
dropped, and so are names Discord matches only with certain command-line arguments.

The icons are `{ "version": "<date>", "icons": { "<name>": "<application id>/<icon hash>", ... } }`,
for the games of the list that have one on Discord's CDN
(`https://cdn.discordapp.com/app-icons/<id>/<hash>.png`). clipper-service looks them up for the
apps' game pickers. They're a file of their own so the list recorders download (and parse, in every
version that's out there) stays exactly as it was.

## Commands

```sh
nx refresh clipper-games   # take a new snapshot (needs the infisical CLI, signed in)
nx fetch clipper-games     # download the list builds use
nx test clipper-games
```
