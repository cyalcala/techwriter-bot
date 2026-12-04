// Benchmark the optional tw-wasm build against the TypeScript the app already ships.
// Evaluation only: nothing in the app imports WASM. Needs a local wasm-bindgen build:
//   cargo build -p tw-wasm --target wasm32-unknown-unknown --release
//   wasm-bindgen --target nodejs --out-dir /tmp/tw-wasm-pkg target/wasm32-unknown-unknown/release/tw_wasm.wasm
//   node scripts/bench-wasm.mjs /tmp/tw-wasm-pkg
// The TS side is bundled on the fly with esbuild (already present through Vite).
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { build } from 'esbuild';

const pkg = resolve(process.argv[2] || '/tmp/tw-wasm-pkg');
const require = createRequire(import.meta.url);
const doc = readFileSync('README.md', 'utf8') + '\n' + readFileSync('docs/FORMAL_VERIFICATION.md', 'utf8');
const wasmBytes = readFileSync(`${pkg}/tw_wasm_bg.wasm`);

const m0 = process.memoryUsage();
const t0 = performance.now();
const w = require(`${pkg}/tw_wasm.js`);
const loadMs = performance.now() - t0;
const t1 = performance.now(); w.lint_markdown('# x', ''); const firstCallMs = performance.now() - t1;
const m1 = process.memoryUsage();

const tsOut = resolve(tmpdir(), 'tw-bench-ts.mjs');
await build({
  stdin: { contents: "export { reviewDocument } from './src/lib/document-review.ts'; export { ArtifactStreamParser } from './src/lib/stream-parser.ts';", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: tsOut, logLevel: 'silent',
});
const { reviewDocument, ArtifactStreamParser } = await import(tsOut);
const time = (n, f) => { for (let i = 0; i < 20; i++) f(); const a = performance.now(); for (let i = 0; i < n; i++) f(); return (performance.now() - a) / n; };
const art = '<artifact type="html">' + '<p>x</p>\n'.repeat(2000) + '</artifact>';

console.log(JSON.stringify({
  wasmRawBytes: wasmBytes.length,
  wasmGzipBytes: gzipSync(wasmBytes, { level: 9 }).length,
  wasmLoadMs: +loadMs.toFixed(2),
  wasmFirstCallMs: +firstCallMs.toFixed(2),
  wasmRssDeltaMB: +((m1.rss - m0.rss) / 1048576).toFixed(1),
  docChars: doc.length,
  lintWasmMs: +time(300, () => w.lint_markdown(doc, '')).toFixed(3),
  lintTsMs: +time(300, () => reviewDocument(doc, [])).toFixed(3),
  artifacts20kWasmMs: +time(100, () => w.parse_artifacts(art)).toFixed(3),
  artifacts20kTsMs: +time(100, () => { const p = new ArtifactStreamParser(() => {}, () => {}); p.feed(art); p.flush(); }).toFixed(3),
}));
