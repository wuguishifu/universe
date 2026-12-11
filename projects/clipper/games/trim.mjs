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
