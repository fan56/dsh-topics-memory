import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const TAB_MODULES = ['tab-topics', 'tab-stats', 'tab-config', 'tab-graph', 'tab-pipeline']
const TAB_FACTORIES = {
  'tab-topics': 'createTopicsTab',
  'tab-stats': 'createStatsTab',
  'tab-config': 'createConfigTab',
  'tab-graph': 'createGraphTab',
  'tab-pipeline': 'createPipelineTab',
}

function buildFixture() {
  const root = mkdtempSync(join(tmpdir(), 'topics-build-client-'))
  mkdirSync(join(root, 'scripts'), { recursive: true })
  mkdirSync(join(root, 'lib', 'client'), { recursive: true })
  copyFileSync(new URL('../scripts/build-client.mjs', import.meta.url), join(root, 'scripts', 'build-client.mjs'))
  writeFileSync(join(root, 'lib', 'client.js'), [
    'globalThis.__ModuleLoader__?.load({})',
    '/* __TMM_TAB_MODULES__ */',
    'export {};',
    '',
  ].join('\n'))
  for (const name of TAB_MODULES) {
    writeFileSync(join(root, 'lib', 'client', `${name}.js`), `export function ${TAB_FACTORIES[name]}() {}\n`)
  }
  return root
}

function runBuild(root) {
  return spawnSync(process.execPath, [join(root, 'scripts', 'build-client.mjs')], { encoding: 'utf8' })
}

test('build-client: non-function tab exports fail the build', () => {
  const root = buildFixture()
  try {
    for (const declaration of ['const helper = 1', 'let helper = 1', 'class Helper {}']) {
      writeFileSync(join(root, 'lib', 'client', 'tab-topics.js'), [
        'export function createTopicsTab() {}',
        `export ${declaration}`,
        '',
      ].join('\n'))
      const result = runBuild(root)
      assert.equal(result.status, 1, result.stderr || result.error?.message || 'build unexpectedly succeeded')
      assert.match(result.stderr, /exports a non-function declaration/)
      assert.match(result.stderr, /tab modules may only export functions/)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('build-client: seam replacement preserves $& literally and keeps test helpers out of factory scope', () => {
  const root = buildFixture()
  try {
    writeFileSync(join(root, 'lib', 'client', 'tab-config.js'), [
      "export function helperForTest() { return '$&' }",
      'export function createConfigTab() { return helperForTest() }',
      '',
    ].join('\n'))
    const result = runBuild(root)
    assert.equal(result.status, 0, result.stderr || result.error?.message || 'build failed')
    const artifact = readFileSync(join(root, 'lib', 'client.js'), 'utf8')
    assert.match(artifact, /return '\$&'/)
    assert.doesNotMatch(artifact, /const \{[^}]*helperForTest/)
    assert.match(artifact, /const \{ createConfigTab \}/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('build-client: vm.Script rejects top-level await in the browser artifact', () => {
  const root = buildFixture()
  try {
    writeFileSync(join(root, 'lib', 'client.js'), [
      'globalThis.__ModuleLoader__?.load({})',
      'await Promise.resolve()',
      '/* __TMM_TAB_MODULES__ */',
      'export {};',
      '',
    ].join('\n'))
    const result = runBuild(root)
    assert.equal(result.status, 1, result.stderr || result.error?.message || 'build unexpectedly succeeded')
    assert.match(result.stderr, /vm\.Script rejected lib\/client\.js as a Classic Script/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('build-client: module fallback catches import and export without spaces', () => {
  const root = buildFixture()
  try {
    for (const moduleLine of ["import'x'", 'export{}']) {
      writeFileSync(join(root, 'lib', 'client.js'), [
        'globalThis.__ModuleLoader__?.load({})',
        moduleLine,
        '/* __TMM_TAB_MODULES__ */',
        'export {};',
        '',
      ].join('\n'))
      const result = runBuild(root)
      assert.equal(result.status, 1, result.stderr || result.error?.message || 'build unexpectedly succeeded')
      assert.match(result.stderr, /still carries module syntax/)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('build-client: require guard accepts lexical boundaries rather than line starts', () => {
  const root = buildFixture()
  try {
    writeFileSync(join(root, 'lib', 'client', 'tab-topics.js'), [
      "export function createTopicsTab() { const loaded = require('node:fs') }",
      '',
    ].join('\n'))
    const result = runBuild(root)
    assert.equal(result.status, 1, result.stderr || result.error?.message || 'build unexpectedly succeeded')
    assert.match(result.stderr, /calls require/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
