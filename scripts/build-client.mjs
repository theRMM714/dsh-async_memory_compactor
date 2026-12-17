import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const result = await build({
  entryPoints: [path.join(root, 'src', 'client', 'index.tsx')],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  external: ['react', 'react/jsx-runtime'],
  write: false,
  legalComments: 'none',
})
const output = result.outputFiles[0]?.text
if (output === undefined) throw new Error('client bundle produced no output')
const wrapped = [
  'window.__ModuleLoader__.load({',
  `  id: ${JSON.stringify(manifest.name)},`,
  '  factory(require) {',
  '    "use strict";',
  '    var module = { exports: {} };',
  '    var exports = module.exports;',
  output,
  '    return module.exports;',
  '  },',
  '});',
  '',
].join('\n')
mkdirSync(path.join(root, 'dist'), { recursive: true })
writeFileSync(path.join(root, 'dist', 'client.js'), wrapped)

const model = await build({
  entryPoints: [path.join(root, 'src', 'client', 'model.ts')],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  write: false,
  legalComments: 'none',
})
const modelOutput = model.outputFiles[0]?.text
if (modelOutput === undefined) throw new Error('client model produced no output')
writeFileSync(path.join(root, 'dist', 'client-model.js'), modelOutput)
