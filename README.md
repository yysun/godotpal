# GodotPal

Launch a trusted Godot project from source with Node.js. GodotPal manages a shared, verified Godot 4.8 stable runtime, imports a private copy of your project and starts the application.

Use it inside a Node launcher that you distribute directly from GitHub. No npm publication, exported game binary or HTTP server is required.

## Quick start

Use Node.js 22 or later and Git. The initial targets are Windows x64 and macOS on Intel and Apple Silicon. Windows x64 and Apple Silicon have been tested with a headless sample.

```sh
npm install github:yysun/godotpal
```

Save this as `start.mjs` beside a self-contained `app/` directory containing `project.godot`, the main scene and its assets.

```js
import { fileURLToPath } from 'node:url'
import { launch } from 'godotpal'

const child = await launch({
  project: fileURLToPath(new URL('./app/', import.meta.url)),
  version: '4.8-stable',
  args: ['--repo', process.cwd()]
})
console.log('Started Godot process', child.pid)
```

Run `node start.mjs`. Godot receives the extra arguments through `OS.get_cmdline_user_args()`. Keep the project path relative to your launcher and pass the caller's working directory as data. Only launch trusted projects. Importing a Godot project can execute code.

For distribution, give your own launcher a Node shebang and a package.json bin entry. Include the project in your package and pin GodotPal to a reviewed Git commit. Users can then run `npx "github:OWNER/APP#TAG"`. GodotPal itself is a library.

## API

- `await resolveEngine(version)` returns the verified executable path. The only supported release and default is `4.8-stable`.
- `await prepare({ project, version })` returns `{ engine, path }` for callers that manage their own process or need headless flags.
- `await launch({ project, version, args })` returns a detached Node ChildProcess after spawn. The parent can exit. Application readiness and single-window behavior belong to the caller.

Preparation reads the source tree into memory and runs the import synchronously on a cache miss. Use a dedicated project directory with no secrets or symlinks. The copy excludes `.godot`, `.git` and `node_modules`. Keep a unique Godot application name for each project's user data.

## Cache and verification

GodotPal uses the current user's local application data directory on Windows and `~/Library/Caches` on macOS.

- `Pal/runtimes/godot/<release>/<platform>/` holds a shared engine. Cooperating launchers coordinate installation per engine. On macOS, GodotPal leaves both `/Applications/Godot.app` and `~/Applications/Godot.app` alone. The first launch may download Godot even if you already have the editor installed.
- `GodotPal/imports/` separates copies by absolute source location, engine version, platform and source content. A changed file gets a fresh import. Old copies remain until manually cleared.

GodotPal can copy a compatible legacy PeekPal engine without modifying the original. Older PeekPal launchers still use their own cache. Neither GitPal nor PeekPal needs to be installed.

The resolver adapts [PeekPal's MIT-licensed launcher](https://github.com/yysun/peekpal/blob/35d1524/app/scripts/runtime.mjs). It checks official download archives with SHA-512 and validates Windows executables with SHA-256. On macOS it checks signature, version, architecture and Gatekeeper assessment. Verification failure stops startup. Close applications using the affected entry before removing it and retrying. Clearing the shared engine may require another download.

## Development

Run `node --test` for offline checks. Set `GODOTPAL_INTEGRATION=1` to also import and run a temporary headless project. This may download Godot and populate the caches.

## License

[MIT](LICENSE) © 2026 Yiyi Sun. Godot is downloaded separately under the [Godot license and notices](https://godotengine.org/license/).

## Startup progress

Pass an optional synchronous `onProgress(phase)` callback to `prepare` or `launch`, or use
`resolveEngine(undefined, onProgress)`. A warm launch reports `checking`. Other phases
are `waiting` for another installer, `downloading`, `verifying` the archive and
`importing` a new project snapshot. Only work that runs emits a phase. Setup can block
the Node event loop, so keep the callback short and animate in a separate process.
