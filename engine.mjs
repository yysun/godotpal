// Find or download the official Godot 4.8 and return its executable. Nothing unverified ever runs.
// curl and tar come with macOS and Windows 10. curl follows the proxy and certificates of the system.
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const release = 'https://github.com/godotengine/godot-builds/releases/download/4.8-stable/'
const win = process.platform === 'win32'
const official = {
  name: 'Godot_v4.8-stable_win64.exe',
  zip: '77434f7784af1cdec189904028a8ba1fe491c101d95eed480f9fe09d960eb33c06bd1115b03f5ad70a644315973b869296eb1cc9b8be45940b0acce4a0dd9b7a',
  exe: '8c7728414c31641c0ce9411dc0e00f2f06915890d7fbf94e63b6592379ee491c',
}
const mac = {
  arm64: '3df1db4f3b3ecfaf9d759166e3129881a3cf88e3c2ad9190cbd6d7831c42826aa13aa468e71d83c27368c6fabd0f5689b6902ce3ce350e60a04ac081ae8991b5',
  x64: '17bfb243272f764d2b29e3748f102ea9a4115b8f2dd40d88b951415b996d158b70dd79f9df3236bab06084ae06123e5374b098a4f84e6b070904f17c9e9eb5f8',
}

const run = (program, ...args) => spawnSync(program, args, { encoding: 'utf8', windowsHide: true })
const passes = (...command) => run(...command).status === 0
const system = name => win ? join(process.env.SystemRoot, 'System32', name + '.exe') : '/usr/bin/' + name
export const matches = (file, algorithm, hash) => createHash(algorithm).update(readFileSync(file)).digest('hex') === hash

export function download(url, hash, file, onProgress) {
  onProgress?.('downloading')
  // Not --retry: with it, the curl of macOS 26 reports success after a failure.
  for (let left = 2; ; left--) {
    const { status, stderr, error } = run(system('curl'), '--fail', '--silent', '--show-error', '--location', '--proto', '=https',
      '--max-time', '300', '--output', file, url)
    if (status === 0 && existsSync(file)) break
    if (!left) throw new Error('Could not download Godot 4.8. Check connectivity and retry. ' + (stderr || error?.message || '').trim())
  }
  onProgress?.('verifying')
  if (!matches(file, 'sha512', hash)) throw new Error('The Godot download failed verification. Retry.')
}

export function unpack(zip, folder) {
  // ditto keeps what the signature of a Mac app covers.
  const done = process.platform === 'darwin' ? passes('/usr/bin/ditto', '-x', '-k', zip, folder) : passes(system('tar'), '-xf', zip, '-C', folder)
  if (!done) throw new Error('Could not unpack Godot 4.8.')
}

function staged(cache, work) {
  const stage = join(cache, 'setup.' + randomUUID())
  mkdirSync(stage, { recursive: true })
  try { return work(stage) } finally { rmSync(stage, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }
}

const signed = app => existsSync(app) &&
  passes('/usr/bin/codesign', '--verify', '--deep', '--strict',
    '-R=anchor apple generic and identifier "org.godotengine.godot" and certificate leaf[subject.OU] = "6K46PWY5DM"', app) &&
  run('/usr/libexec/PlistBuddy', '-c', 'Print CFBundleShortVersionString', join(app, 'Contents/Info.plist')).stdout?.trim() === '4.8' &&
  passes('/usr/sbin/spctl', '--assess', '--type', 'execute', app)

import { copyFileSync, closeSync, constants, openSync } from 'node:fs'
import { createServer } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'

export const version = '4.8-stable'
export function platformKey(platform = process.platform, arch = process.arch) {
  if (platform === 'win32' && arch === 'x64') return 'windows-x64'
  if (platform === 'darwin' && ['x64', 'arm64'].includes(arch)) return 'macos-' + arch
  throw new Error('Unsupported GodotPal platform: ' + platform + '/' + arch)
}

export function root() {
  platformKey()
  if (!win) return join(homedir(), 'Library', 'Caches')
  if (!process.env.LOCALAPPDATA) throw new Error('LOCALAPPDATA is required')
  return process.env.LOCALAPPDATA
}

// OS-owned locks disappear on process exit, including abnormal termination.
async function lock(dir) {
  if (!win) {
    const O_EXLOCK = 0x20 // Darwin
    const fd = openSync(join(dir, 'install.lock'), constants.O_RDWR | constants.O_CREAT |
      constants.O_NONBLOCK | O_EXLOCK, 0o600)
    return () => closeSync(fd)
  }
  const id = createHash('sha256').update(dir.toLowerCase()).digest('hex')
  const server = createServer(socket => socket.destroy())
  await new Promise((resolve, reject) => server.once('error', reject)
    .listen('\\\\.\\pipe\\godotpal-' + id, resolve))
  return () => server.close()
}

// lipo treats every argument after -verify_arch as an architecture.
export function macArchCommand(binary, arch) {
  return ['/usr/bin/lipo', binary, '-verify_arch', arch]
}

export async function resolveEngine(requested = version, onProgress) {
  if (requested !== version) throw new Error('Supported Godot release: ' + version)
  const base = root()
  const arch = process.arch === 'x64' ? 'x86_64' : process.arch
  const dir = join(base, 'Pal', 'runtimes', 'godot', version, platformKey())
  const name = win ? official.name : 'Godot.app'
  const dest = join(dir, name)
  const legacy = win ? join(base, 'PeekPal', name) : join(base, 'PeekPal', '4.8-' + arch, name)
  const valid = win ? path => existsSync(path) && matches(path, 'sha256', official.exe)
    : path => signed(path) && passes(...macArchCommand(join(path, 'Contents/MacOS/Godot'), arch))
  const program = path => win ? path : join(path, 'Contents/MacOS/Godot')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const deadline = Date.now() + 930000
  onProgress?.('checking')
  let releaseLock, waiting = false
  while (!releaseLock) {
    if (valid(dest)) return program(dest)
    try { releaseLock = await lock(dir) } catch (error) {
      if (!['EADDRINUSE', 'EAGAIN'].includes(error.code) || Date.now() >= deadline) throw error
      if (!waiting) onProgress?.('waiting')
      waiting = true
      await wait(300)
    }
  }
  try {
    if (!existsSync(dest)) staged(dir, stage => {
      const candidate = join(stage, name)
      if (valid(legacy)) {
        if (win) copyFileSync(legacy, candidate)
        else if (!passes('/usr/bin/ditto', legacy, candidate)) throw new Error('Cannot copy ' + legacy)
      } else {
        const zip = join(stage, 'godot.zip')
        const asset = win ? name : 'Godot_v4.8-stable_macos.' + arch
        download(release + asset + '.zip', win ? official.zip : mac[process.arch], zip, onProgress)
        unpack(zip, stage)
      }
      if (!valid(candidate)) throw new Error('Godot candidate failed verification')
      renameSync(candidate, dest)
    })
    if (!valid(dest)) throw new Error('Close users of this runtime, remove the invalid entry and retry: ' + dest)
    return program(dest)
  } finally { releaseLock() }
}
