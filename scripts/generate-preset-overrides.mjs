import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const packageRoot = process.argv[2] ?? process.env.DSH_WEB_APP_ROOT

if (packageRoot === undefined) {
  console.error('Usage: pnpm generate:presets -- <path-to-@deepseek-ai/dsh-web-app>')
  process.exit(1)
}

const manifestPath = path.join(packageRoot, 'package.json')
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
const listedPatches = Array.isArray(manifest.dsh?.bundle?.patch)
  ? manifest.dsh.bundle.patch.filter((patch) => /^\.\/presets\/[^/]+\.patch\.yml$/.test(patch))
  : []
const patchPaths = listedPatches.length > 0
  ? listedPatches.map((patch) => path.join(packageRoot, patch))
  : fs.readdirSync(path.join(packageRoot, 'presets'))
    .filter((name) => name.endsWith('.patch.yml'))
    .map((name) => path.join(packageRoot, 'presets', name))

if (patchPaths.length === 0) throw new Error('no shipped preset patches found')

function overrideFor(patchPath) {
  const id = path.basename(patchPath, '.patch.yml')
  const source = fs.readFileSync(patchPath, 'utf8').replaceAll('\r\n', '\n')
  const lines = source.split('\n')
  const insert = lines.findIndex((line) => /^- insert:\s*$/.test(line))
  if (insert === -1) throw new Error(`${id}: no insert wrapper`)
  const declaration = lines.slice(insert + 1)
    .map((line) => (line.startsWith('    ') ? line.slice(4) : line))
    .join('\n')
    .trimEnd()
  const replaced = declaration.replace(
    /^([ \t]*)- id: compaction-basic\n\1  name: '@deepseek-ai\/dsh-compaction-basic'$/m,
    (_, indent) => [
      `${indent}- id: async-memory-compactor`,
      `${indent}  name: dsh-async-memory-compactor/router`,
      `${indent}  config:`,
      `${indent}    presetId: ${id}`,
    ].join('\n'),
  )
  if (replaced === declaration) throw new Error(`${id}: no native compaction row to replace`)
  return [
    `# Shipped preset ${id} with its compaction backend replaced by the selection row.`,
    replaced,
  ].join('\n')
}

const output = [
  '- id: compaction-basic',
  '  disabled: true',
  '',
  '- insert:',
  '    - id: async-memory-compactor',
  '      name: dsh-async-memory-compactor',
  '',
  "# DSH's shipped presets own compaction in an isolated group. Each preset below",
  '# restates its shipped declaration with the compactor router injected in that group.',
  `# Generated from the @deepseek-ai/dsh-web-app ${manifest.version} preset declarations.`,
  '# Re-generate this file when the shipped preset plugin lists change.',
  '',
  ...patchPaths.map((patch) => overrideFor(patch)),
  '',
].join('\n')

fs.writeFileSync(path.join(repoRoot, 'cordis.patch.yml'), output)
console.log(`wrote ${patchPaths.length} preset overrides for dsh-web-app ${manifest.version}`)
