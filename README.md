# Universe

An Nx + pnpm monorepo.

| Directory   | What                                                                    |
| ----------- | ----------------------------------------------------------------------- |
| `projects/` | Apps, grouped by project (`projects/<project>/<app>`).                  |
| `platform/` | Services and clients shared across projects, imported as `@platform/*`. |
| `libs/`     | Shared libraries, imported as `@libs/*`.                                |
| `tools/`    | Dev tooling: environment setup, scripts, build plugins.                 |

To get running, see [tools/environment](tools/environment).
