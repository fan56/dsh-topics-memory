import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const TAB_MODULES = ['tab-topics', 'tab-stats', 'tab-config', 'tab-graph', 'tab-pipeline']

test('build-client: non-function tab exports fail the build', () => {
  const root = mkdtempSync(join(tmpdir(), 'topics-build-client-'))
  try {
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
      writeFileSync(join(root, 'lib', 'client', `${name}.js`), `export function create${name}() {}\n`)
    }

    for (const declaration of ['const helper = 1', 'let helper = 1', 'class Helper {}']) {
      writeFileSync(join(root, 'lib', 'client', 'tab-topics.js'), [
        'export function createTopicsTab() {}',
        `export ${declaration}`,
        '',
      ].join('\n'))
      const result = spawnSync(process.execPath, [join(root, 'scripts', 'build-client.mjs')], { encoding: 'utf8' })
      assert.equal(result.status, 1, result.stderr || result.error?.message || 'build unexpectedly succeeded')
      assert.match(result.stderr, /exports a non-function declaration/)
      assert.match(result.stderr, /tab modules may only export functions/)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
