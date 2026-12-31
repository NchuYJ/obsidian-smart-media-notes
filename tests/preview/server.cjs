const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '../..');
async function start() {
const javascript = (await esbuild.build({
  entryPoints: [path.join(__dirname, 'main.ts')], bundle: true, write: false,
  format: 'iife', platform: 'browser', target: 'es2018',
  alias: { obsidian: path.join(__dirname, 'obsidian.ts') },
  plugins: [{ name: 'vocablab-contract', setup(build) {
    build.onResolve({ filter: /^vocablab-reading-contract$/ }, () => ({ path: 'reader-paint', namespace: 'vocablab-contract' }));
    build.onLoad({ filter: /.*/, namespace: 'vocablab-contract' }, () => {
      const filename = path.resolve(root, '../vocablab/src/reading/reader.ts');
      if (!fs.existsSync(filename)) return { contents: 'export const available = false; export function paint() {}', loader: 'ts' };
      const reader = fs.readFileSync(filename, 'utf8');
      const start = reader.indexOf('\tprivate paint(');
      const end = reader.indexOf('\tprivate popup(', start);
      if (start < 0 || end < 0) throw new Error('VocabLab paint method changed; update the compatibility fixture.');
      return { contents: 'export const available = true;\n' + reader.slice(start, end).replace('private paint(', 'export function paint('), loader: 'ts' };
    });
  } }],
})).outputFiles[0].contents;
const routes = {
  '/': ['text/html; charset=utf-8', () => fs.readFileSync(path.join(__dirname, 'index.html'))],
  '/styles.css': ['text/css; charset=utf-8', () => fs.readFileSync(path.join(root, 'styles.css'))],
  '/preview.js': ['application/javascript; charset=utf-8', () => javascript],
};
const server = http.createServer((request, response) => {
  const route = routes[request.url];
  if (!route) { response.writeHead(404).end(); return; }
  response.writeHead(200, { 'Content-Type': route[0], 'Cache-Control': 'no-store' });
  response.end(route[1]());
});
server.listen(0, '127.0.0.1', () => console.log(`Transcript preview: http://127.0.0.1:${server.address().port}`));
}
start().catch((error) => { console.error(error); process.exitCode = 1; });
