// Source transform shared by the dev server and the build.
// TypeScript is turned into JavaScript with Node's built-in type stripper
// (node:module.stripTypeScriptTypes), so the project needs no compiler package.
import { stripTypeScriptTypes } from 'node:module';
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Strip types from a .ts module. With `rewriteExtensions`, relative `.ts` specifiers become `.js`. */
export function transformTs(source, { rewriteExtensions = false, sourcePath } = {}) {
  let code = stripTypeScriptTypes(source, { mode: 'strip' });
  // Workers share these modules with the page and do not have its import map.
  if (sourcePath) {
    const dir = posix.dirname(sourcePath.replace(/\\/g, '/'));
    code = code.replace(/(from\s*|import\(\s*)(['"])(#(?:core|geometry|layout|components|render|editor))\2/g, (all, prefix, quote, key) => {
      const target = browserImports[key];
      if (!target) return all;
      const route = posix.relative(dir, target);
      return `${prefix}${quote}${route.startsWith('.') ? route : './' + route}${quote}`;
    });
  }
  if (rewriteExtensions) code = rewriteTsSpecifiers(code);
  return code;
}

const browserImports = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).imports ?? {};

/** Rewrites `from './x.ts'`, `import('./x.ts')` and `importRoute('./x.ts')` to `.js`. Only relative specifiers are touched. */
export function rewriteTsSpecifiers(code) {
  return code.replace(/(from\s*|import(?:Route)?\s*\(\s*)(['"])(\.{1,2}\/[^'"]+?)\.ts\2/g, '$1$2$3.js$2');
}

/** Import map generated from the "imports" field of the root package.json. */
export function importMap({ extension = '.ts' } = {}) {
  const imports = {};
  for (const [key, target] of Object.entries(browserImports)) {
    imports[key] = '/' + target.replace(/^\.\//, '').replace(/\.ts$/, extension);
  }
  return JSON.stringify({ imports }, null, 2);
}

/** Inserts the import map into the HTML entry and points scripts at the right extension. */
export function transformHtml(html, { extension = '.ts' } = {}) {
  const tag = `<script type="importmap">\n${importMap({ extension })}\n</script>`;
  let out = html.replace('<!-- importmap -->', tag);
  if (extension === '.js') out = out.replace(/(src="[^"]+)\.ts"/g, '$1.js"');
  return out;
}
