import { rollup } from 'rollup';
import { brotliCompressSync } from 'node:zlib';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

export async function build(mode, output) {
  if (!['single', 'split'].includes(mode)) throw new RangeError('无效构建方式');
  const bundle = await rollup({ input: resolve(root, 'console/main.js') });
  try {
    const built = await bundle.write({ dir: output, format: 'es', inlineDynamicImports: mode === 'single',
      compact: true, entryFileNames: 'assets/[name]-[hash].js', chunkFileNames: 'assets/[name]-[hash].js' });
    const chunks = built.output.filter(row => row.type === 'chunk').map(row => ({
      path: '/' + row.fileName,
      entry: row.isEntry,
      bytes: Buffer.byteLength(row.code),
      brotli: brotliCompressSync(row.code).byteLength,
      modules: Object.keys(row.modules).map(file => relative(root, file)).sort(),
      dynamic: row.dynamicImports,
    }));
    const html = await readFile(resolve(root, 'console/index.html'), 'utf8');
    await mkdir(output, { recursive: true });
    await writeFile(resolve(output, 'index.html'), html.replace('__MAIN__', chunks.find(row => row.entry).path));
    await copyFile(resolve(root, 'console/main.css'), resolve(output, 'main.css'));
    const manifest = { mode, chunks };
    await writeFile(resolve(output, 'manifest.json'), JSON.stringify(manifest, null, 2));
    return manifest;
  } finally {
    await bundle.close();
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  for (const mode of ['split', 'single']) console.log(JSON.stringify(await build(mode, resolve('dist', mode)), null, 2));
}
