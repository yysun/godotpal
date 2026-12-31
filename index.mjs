// Import a trusted, self-contained project outside its source tree and launch it.
import { createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { resolveEngine, root, platformKey, version } from './engine.mjs'

export { resolveEngine }

function snapshot(dir, prefix = '') {
  const files = []
  for (const item of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    if (['.git', '.godot', 'node_modules'].includes(item.name)) continue
    const path = join(prefix, item.name)
    if (item.isDirectory()) files.push(...snapshot(dir, path))
    else if (item.isFile()) files.push([path, readFileSync(join(dir, path))])
    else throw new Error('Unsupported project entry: ' + path)
  }
  return files
}

export async function prepare({ project, version: requested = version, onProgress }) {
  const dir = resolve(project)
  if (!existsSync(join(dir, 'project.godot'))) throw new Error('Missing project.godot in ' + dir)
  const files = snapshot(dir)
  const engine = await resolveEngine(requested, onProgress)
  const app = createHash('sha256').update(dir).digest('hex')
  const cache = join(root(), 'GodotPal', 'imports', app, requested, platformKey())
  const key = createHash('sha256')
  for (const [path, data] of files) {
    key.update(JSON.stringify([path, createHash('sha256').update(data).digest('hex')]))
  }
  const target = join(cache, key.digest('hex'))
  const ready = () => existsSync(join(target, 'project.godot'))
  if (!ready()) {
    mkdirSync(cache, { recursive: true, mode: 0o700 })
    const stage = mkdtempSync(join(cache, 'import-'))
    try {
      for (const [path, data] of files) {
        mkdirSync(dirname(join(stage, path)), { recursive: true })
        writeFileSync(join(stage, path), data)
      }
      onProgress?.('importing')
      const result = spawnSync(engine, ['--headless', '--path', stage, '--import'], {
        cwd: stage, encoding: 'utf8', windowsHide: true, timeout: 180000
      })
      if (result.error) throw result.error
      if (result.status !== 0 || /ERROR:/.test(result.stderr + result.stdout)) {
        throw new Error('Godot import failed\n' + result.stderr + result.stdout)
      }
      try { renameSync(stage, target) } catch (error) {
        if (!ready()) throw error // A parallel import may have finished first.
      }
    } finally {
      rmSync(stage, { recursive: true, force: true, maxRetries: 5 })
    }
  }
  return { engine, path: target }
}

export async function launch({ args = [], ...options }) {
  const { engine, path } = await prepare(options)
  const child = spawn(engine, ['--path', path, '--', ...args], {
    cwd: path, detached: true, stdio: 'ignore'
  })
  await new Promise((ok, fail) => child.once('error', fail).once('spawn', ok))
  child.unref()
  return child
}
