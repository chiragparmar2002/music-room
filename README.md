# Team Music Room

A private Chrome extension that gives a team one shared YouTube music queue.

**Working now (Phase 1):** Google login for approved people, creating, joining and
leaving rooms, and seeing who is online. Songs and the shared player come next.

- [docs/setup.md](docs/setup.md): setting up Supabase, Google login and the extension

## Where things are

| Folder | Contents |
|---|---|
| `extension/` | The Chrome extension. `src/background` holds login, room state and the live connection. `src/ui` only displays it |
| `extension/e2e/` | Tests with several people in real Chrome windows, against a local copy of the database |
| `supabase/migrations/` | Every database change, applied to the live project when merged to `main` |
| `supabase/tests/` | Tests for the access rules and database functions |

Never change tables in the Supabase dashboard. Add a migration file instead.

## Commands

Run these in `extension/`. They need Node 24, and the last one needs Chrome.

| Command | What it does |
|---|---|
| `npm ci` | Installs everything |
| `npm run build` | Builds the extension into `dist/` |
| `npm run typecheck`, `npm run lint`, `npm test` | The checks that run on every pull request |
| `npm run test:sql` | Database tests, without Docker |
| `npm run test:e2e` | Several people using the extension at once |

## Releasing

Raise `version` in `extension/package.json`, merge it, then push a tag with the same
number, such as `v0.1.0`. GitHub builds the zip and attaches it to a release.
