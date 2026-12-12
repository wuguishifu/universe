// Cuts Discord's list of detectable applications down to what clipper needs to recognize a game:
// each game's name and its Windows executables.

/**
 * An executable clipper can match. Discord lists each as the end of its lowercase path
 * (`win64/cs2.exe`), matched against a running process's path. It also lists launchers (not the game
 * itself), other platforms' apps, and `>`-prefixed names that only match with certain command-line
 * arguments, which can't be read from a game that anti-cheat protects.
 */
const matchable = (executable) =>
  executable.os === 'win32' &&
  !executable.is_launcher &&
  typeof executable.name === 'string' &&
  executable.name.length > 0 &&
  !executable.name.startsWith('>');

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * `{ version, games: [[name, [exe, ...]], ...] }`, sorted so the same list always trims to the same
 * bytes. Games with nothing matchable are left out.
 */
export const trim = (applications, version) => {
  const games = [];
  for (const application of applications) {
    const exes = [
      ...new Set(
        (application.executables ?? [])
          .filter(matchable)
          .map((executable) =>
            executable.name.toLowerCase().replaceAll('\\', '/'),
          ),
      ),
    ].sort(compare);
    if (exes.length > 0 && application.name) {
      games.push([application.name, exes]);
    }
  }
  games.sort(
    (a, b) => compare(a[0], b[0]) || compare(a[1].join('\n'), b[1].join('\n')),
  );
  return { version, games };
};

/** A Discord snowflake, and an icon hash: hex, sometimes `a_`-prefixed for an animated icon. */
const SNOWFLAKE = /^\d{1,20}$/;
const ICON_HASH = /^(a_)?[0-9a-f]{32}$/;

/**
 * `{ version, icons: { name: "<application id>/<icon hash>", ... } }`: each game of `trimmed` that
 * has an icon on Discord's CDN (`https://cdn.discordapp.com/app-icons/<id>/<hash>.png`). It's a
 * file of its own rather than more fields in the games list, so the list recorders download stays
 * as it was. Where Discord has two apps of one name with icons, the first by id (as text) wins, so
 * the same list always gives the same bytes.
 */
export const trimIcons = (applications, trimmed) => {
  const wanted = new Set(trimmed.games.map(([name]) => name));
  const candidates = [];
  for (const application of applications) {
    const { name, id, icon_hash: hash } = application;
    if (
      wanted.has(name) &&
      typeof id === 'string' &&
      SNOWFLAKE.test(id) &&
      typeof hash === 'string' &&
      ICON_HASH.test(hash)
    ) {
      candidates.push([name, `${id}/${hash}`]);
    }
  }
  candidates.sort((a, b) => compare(a[0], b[0]) || compare(a[1], b[1]));
  // No prototype, so a game called `__proto__` is just a key.
  const icons = Object.create(null);
  for (const [name, icon] of candidates) {
    if (!Object.hasOwn(icons, name)) icons[name] = icon;
  }
  return { version: trimmed.version, icons };
};
