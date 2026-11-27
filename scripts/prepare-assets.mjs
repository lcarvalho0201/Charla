// Copies runtime assets that must be served as plain files (not bundled) into public/.
//   node scripts/prepare-assets.mjs            -> vendor files only
//   node scripts/prepare-assets.mjs --models   -> also download Whisper models (skips ones already present)
import { copyFile, mkdir, stat, rename } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// whisper.cpp WASM build. It spawns pthread workers from its own URL, so it must not go through the bundler.
const VENDOR = [
  ['node_modules/@transcribe/shout/src/shout/shout.wasm.js', 'public/vendor/shout/shout.wasm.js'],
  ['node_modules/@transcribe/shout/src/shout/shout.wasm_no-simd.js', 'public/vendor/shout/shout.wasm_no-simd.js'],
];

// Quantized multilingual ggml models (MIT, ggerganov/whisper.cpp on Hugging Face).
const HF = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main';
const MODELS = [
  { file: 'ggml-tiny-q5_1.bin', minBytes: 30_000_000 },
  { file: 'ggml-base-q5_1.bin', minBytes: 55_000_000 },
];

async function exists(path, minBytes = 1) {
  try {
    return (await stat(path)).size >= minBytes;
  } catch {
    return false;
  }
}

for (const [from, to] of VENDOR) {
  await mkdir(dirname(join(root, to)), { recursive: true });
  await copyFile(join(root, from), join(root, to));
}
console.log('vendor: copied whisper.cpp wasm');

if (process.argv.includes('--models')) {
  const dir = join(root, 'public/models');
  await mkdir(dir, { recursive: true });
  for (const { file, minBytes } of MODELS) {
    const dest = join(dir, file);
    if (await exists(dest, minBytes)) {
      console.log(`models: ${file} present`);
      continue;
    }
    console.log(`models: downloading ${file}…`);
    const res = await fetch(`${HF}/${file}`);
    if (!res.ok || !res.body) throw new Error(`download failed for ${file}: ${res.status}`);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(dest + '.part'));
    if (!(await exists(dest + '.part', minBytes))) throw new Error(`${file} is smaller than expected`);
    await rename(dest + '.part', dest);
    console.log(`models: ${file} done`);
  }
}
