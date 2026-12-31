// Offline checks and optional integration with the verified engine.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { macArchCommand, platformKey, root, version } from './engine.mjs'
import { prepare, resolveEngine } from './index.mjs'

test('lipo receives the executable before the architecture list', () => {
  const binary = '/Applications/My Apps/Godot.app/Contents/MacOS/Godot'
  for (const arch of ['arm64', 'x86_64']) {
    assert.deepEqual(macArchCommand(binary, arch), ['/usr/bin/lipo', binary, '-verify_arch', arch])
  }
})

test('isolates platform assets and rejects unsupported combinations', () => {
  assert.equal(platformKey('win32','x64'), 'windows-x64')
  assert.equal(platformKey('darwin','arm64'), 'macos-arm64')
  assert.equal(platformKey('darwin','x64'), 'macos-x64')
  assert.throws(() => platformKey('win32','arm64'), /Unsupported/)
})
test('rejects unpinned versions and missing projects before setup', async () => {
  await assert.rejects(resolveEngine('latest'), /Supported/)
  await assert.rejects(prepare({ project: 'missing' }), /project.godot/)
})
test('imports once, runs headless and isolates changed source', { skip: !process.env.GODOTPAL_INTEGRATION }, async t => {
  const project = mkdtempSync(join(tmpdir(), 'GodotPal test '))
  t.after(() => rmSync(project, { recursive: true, force: true }))
  writeFileSync(join(project, 'project.godot'), 'config_version=5\n[application]\nconfig/name="GodotPalTest"\nrun/main_scene="res://main.tscn"\n')
  writeFileSync(join(project, 'main.tscn'), '[gd_scene load_steps=2 format=3]\n[ext_resource type="Script" path="res://main.gd" id="1"]\n[node name="Main" type="Node"]\nscript = ExtResource("1")\n')
  const script = join(project, 'main.gd')
  writeFileSync(script, 'extends Node\nfunc _ready():\n    print(OS.get_cmdline_user_args()[0])\n    get_tree().quit()\n')
  const events = []
  const onProgress = phase => events.push(phase)
  const first = await prepare({ project, onProgress })
  assert.equal(events[0], 'checking')
  if (events.includes('downloading') || process.env.GODOTPAL_EMPTY_CACHE) {
    assert.deepEqual(events, ['checking', 'downloading', 'verifying', 'importing'])
  }
  events.length = 0
  assert.deepEqual(await prepare({ project, onProgress }), first)
  assert.deepEqual(events, ['checking'])
  const executable = process.platform === 'darwin'
    ? 'Godot.app/Contents/MacOS/Godot' : 'Godot_v4.8-stable_win64.exe'
  assert.equal(first.engine, join(root(), 'Pal', 'runtimes', 'godot', version, platformKey(), executable))
  assert.deepEqual(await prepare({ project }), first)
  assert.equal(existsSync(join(project, '.godot')), false)
  const result = spawnSync(first.engine, ['--headless', '--path', first.path, '--', 'hello world'], { encoding: 'utf8', timeout: 20000 })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /hello world/)
  writeFileSync(script, readFileSync(script, 'utf8') + '\n')
  assert.notEqual((await prepare({ project })).path, first.path)
})
