#!/usr/bin/env node
// Client-artifact post-step for the browser half (same guard as the
// dsh-web-search-anysearch precedent, scripts/build-client.mjs).
//
// Since T6b the client half is split into the shell (src/client.ts) plus five
// tab modules (src/client/tab-*.ts, types in src/client/shared.ts). All six
// are compiled by the same `tsc` run as the Host half, which is what keeps
// the Client half type-checked. But a `.ts` file inside a `"type": "module"`
// package is ALWAYS a module under `module: NodeNext`, even when its source
// declares neither imports nor exports, so `tsc` appends the `export {}`
// module marker to `lib/client.js` and emits the tab modules as separate
// `lib/client/tab-*.js` files.
//
// The browser module table evaluates a Client artifact as a CLASSIC script
// (`window.__ModuleLoader__.load({ id, factory })`), where a top-level
// `export {}` is a SyntaxError — the page would lose the whole artifact, and
// with it the topics-memory nav entry and panel. This step:
//
// 1. reads the five tab modules' emit in registry order, strips the `export`
//    declaration prefix and proves each fragment is free of module syntax and
//    never touches the host `require` (tab modules receive everything as
//    their TabContext argument — see src/client/shared.ts);
// 2. wraps each fragment in its own IIFE so top-level names cannot collide in
//    the shell factory, then splices the exported tab factories into the
//    `/* __TMM_TAB_MODULES__ */` seam inside the shell's factory (src/client.ts),
//    where the shell's `declare function createXxxTab` lines pin the type-level
//    contract;
// 3. removes exactly the shell's `export {}` marker, proves the assembled
//    result is free of module syntax, and runs `node --check` on the artifact,
//    so duplicate declarations and other parse failures are loud at build time
//    instead of silent in the browser;
// 4. deletes the spliced intermediates (`lib/client/tab-*.js`, the stray
//    `lib/client/shared.js`) so `lib/` keeps exactly one client artifact —
//    the emitted `.d.ts` files stay, they are the type surface.
//
// The removal happens on the last lines, after every statement the source
// declares, so the source map's line mappings for the body stay valid.

import { readFile, rm, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const artifact = path.join(repoRoot, 'lib', 'client.js')
const clientDir = path.join(repoRoot, 'lib', 'client')

/** The five tab modules, in the shell registry's order (src/client.ts TABS). */
const TAB_MODULES = ['tab-topics', 'tab-stats', 'tab-config', 'tab-graph', 'tab-pipeline']

/** Indentation of the factory body in the emitted shell (the seam's depth; the printer prints four spaces per nesting level, factory body = level three). */
const SEAM_INDENT = '            '

async function readTabFragment(name) {
  const source = await readFile(path.join(clientDir, `${name}.js`), 'utf8')
  const nonFunctionExport = source.match(/^export\s+(?!(?:async\s+)?function\b).*$/m)?.[0].trim()
  if (nonFunctionExport !== undefined) {
    return { fail: `${name}.js exports a non-function declaration (${nonFunctionExport}) — tab modules may only export functions` }
  }
  // The tab modules are `export function`-only ESM; drop the prefix. `import`
  // never appears: their imports are type-only and erased by tsc.
  const stripped = source.replace(/^export (?=(?:async )?function\b)/gm, '')
  if (moduleSyntax(stripped) !== undefined) {
    return { fail: `${name}.js still carries module syntax (${moduleSyntax(stripped)}) — a tab module may only declare functions` }
  }
  if (/^\s*require\s*\(/m.test(stripped)) {
    return { fail: `${name}.js calls require — a tab module receives everything through its TabContext` }
  }
  if (stripped.trim() === '') {
    return { fail: `${name}.js compiled empty` }
  }
  const exportedFunctions = [...source.matchAll(/^export (?:async )?function (\w+)/gm)].map(match => match[1])
  if (exportedFunctions.length === 0) {
    return { fail: `${name}.js exports no tab factory function` }
  }
  const indented = stripped.trimEnd().split('\n').map(line => (line === '' ? '' : SEAM_INDENT + line)).join('\n')
  const names = exportedFunctions.join(', ')
  const returned = exportedFunctions.join(', ')
  return {
    fragment: [
      `const { ${names} } = (() => {`,
      indented,
      `${SEAM_INDENT}  return { ${returned} }`,
      `${SEAM_INDENT}})();`,
    ].join('\n'),
  }
}

const source = await readFile(artifact, 'utf8')
const SEAM = '/* __TMM_TAB_MODULES__ */'

const fragments = []
for (const name of TAB_MODULES) {
  const read = await readTabFragment(name)
  if (read.fail) {
    console.error(`build-client: FAIL — ${read.fail}`)
    console.error("build-client: see this script's header and src/client/shared.ts for the tab-module contract")
    process.exit(1)
  }
  fragments.push(read.fragment)
}

const seamLine = new RegExp(`^ *${SEAM.replace(/[*/]/g, '\\$&')}$`, 'm')
if (!seamLine.test(source)) {
  console.error('build-client: FAIL — lib/client.js lost the __TMM_TAB_MODULES__ seam (see src/client.ts)')
  process.exit(1)
}
// Replace the whole seam line (its own indent included) — fragment lines
// already carry the seam's indentation.
const spliced = source.replace(seamLine, fragments.join('\n\n'))

// The shell is a module too (`"type": "module"`), so its emit ends in the
// same `export {}` marker; strip it after the splice, on the last lines.
const stripped = spliced.replace(/\nexport \{\};\n/, '\n')

if (moduleSyntax(stripped) !== undefined) {
  console.error(`build-client: FAIL — lib/client.js still carries module syntax (${moduleSyntax(stripped)})`)
  console.error('build-client: a Client artifact must be a classic script; see this script\'s header')
  process.exit(1)
}
if (!stripped.includes('__ModuleLoader__')) {
  console.error('build-client: FAIL — lib/client.js never reaches window.__ModuleLoader__.load')
  process.exit(1)
}
await writeFile(artifact, stripped)

const syntax = spawnSync(process.execPath, ['--check', artifact], { encoding: 'utf8' })
if (syntax.error !== undefined || syntax.status !== 0) {
  console.error('build-client: FAIL — node --check rejected lib/client.js')
  if (syntax.error !== undefined) console.error(syntax.error.message)
  if (syntax.stderr !== '') console.error(syntax.stderr.trimEnd())
  process.exit(1)
}

// Spliced intermediates out; `.d.ts` type surface stays.
for (const name of TAB_MODULES) await rm(path.join(clientDir, `${name}.js`), { force: true })
await rm(path.join(clientDir, 'shared.js'), { force: true })

console.log(
  `build-client: OK — lib/client.js is a classic script (${TAB_MODULES.length} isolated tab modules; module marker stripped; node --check passed)`,
)

/** The first top-level `import`/`export` statement, or `undefined` when the script has none. */
function moduleSyntax(text) {
  return text.match(/^\s*(?:import|export)\s.*$/m)?.[0].trim()
}
