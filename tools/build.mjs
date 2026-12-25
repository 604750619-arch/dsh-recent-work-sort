import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const pkg = JSON.parse(await readFile('package.json', 'utf8'))
const dest = resolve('dist')
const platformImports = ['react', 'react/*', '@deepseek-ai/*']
const cssModule = './generated-sidebar-css'
const vendor = {
  '@deepseek-ai/dsh-api-workspace-controller/default-workspace': './src/vendor/dsh-api-workspace-controller/default-workspace.ts',
  '@deepseek-ai/dsh-api-session-controller/client/directories': './src/vendor/dsh-api-session-controller/client/sessions/directories.ts',
  '@deepseek-ai/dsh-util-text-search': './src/vendor/dsh-util-text-search/index.ts',
  '@deepseek-ai/dsh-util-values': './src/vendor/dsh-util-values/index.ts',
  '@deepseek-ai/dsh-util-workspace-path': './src/vendor/dsh-util-workspace-path/index.ts',
}

function provideCss(css) {
  return {
    name: 'sidebar-css',
    setup(builder) {
      builder.onResolve({ filter: /^\.\/generated-sidebar-css$/ }, () => ({ path: cssModule, namespace: 'sidebar' }))
      builder.onLoad({ filter: /.*/, namespace: 'sidebar' }, () => ({ contents: JSON.stringify(css), loader: 'json' }))
    },
  }
}

const clientOptions = {
  entryPoints: ['src/client.tsx'],
  bundle: true,
  write: false,
  outfile: resolve(dest, 'client.js'),
  target: 'es2022',
  format: 'cjs',
  jsx: 'automatic',
  external: platformImports,
  alias: vendor,
  loader: { '.module.css': 'local-css' },
  minify: false,
  legalComments: 'none',
  metafile: true,
}

const probe = await build({ ...clientOptions, plugins: [provideCss('')] })
const css = probe.outputFiles.find(file => file.path.endsWith('.css'))?.text
if (!css) throw new Error('No workspace styles were built.')
const client = await build({ ...clientOptions, plugins: [provideCss(css)] })
const js = client.outputFiles.find(file => file.path.endsWith('.js'))
const external = Object.values(client.metafile.outputs).flatMap(output => output.imports)
  .filter(({ external, path }) => external && path.startsWith('@deepseek-ai/'))
  .map(({ path }) => path)
const undeclared = [...new Set(external)].filter(specifier => !pkg.dsh.client.external.includes(specifier))
if (undeclared.length > 0) throw new Error('Declare DSH Client imports in package.json: ' + undeclared.join(', '))

await mkdir(dirname(js.path), { recursive: true })
await writeFile(js.path, `window.__ModuleLoader__.load({
  id: ${JSON.stringify(pkg.name)},
  factory(require) {
    const module = { exports: {} };
    const exports = module.exports;
${js.text}
    return module.exports;
  }
});\n`)

await build({
  entryPoints: ['src/host.mjs'],
  bundle: true,
  outfile: resolve(dest, 'host.js'),
  platform: 'node',
  format: 'esm',
  target: 'node22',
  legalComments: 'none',
})
