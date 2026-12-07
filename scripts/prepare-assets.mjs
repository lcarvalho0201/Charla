// Prepares runtime assets served as plain files from public/ (all gitignored):
//  - public/ort/: ONNX Runtime WASM builds. The worker picks JSPI (17 MB) when WebAssembly.Suspending
//    exists, else asyncify (27 MB).
//  - public/models/: the Whisper "lite" files (fp16 encoder + 8-bit decoder) for base (primary) and
//    tiny (fallback), from onnx-community on Hugging Face (MIT). Downloaded once; skipped if present.
import { copyFile, mkdir, rename, stat } from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MODEL_FILES, MODEL_REVISIONS, ortFile } from '../src/lib/speech/files.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

const ortSrc = join(root, 'node_modules/onnxruntime-web/dist')
const ortDest = join(root, 'public/ort')
await mkdir(ortDest, { recursive: true })
for (const build of ['jspi', 'asyncify']) {
  for (const ext of ['mjs', 'wasm']) {
    const file = ortFile(build, ext)
    await copyFile(join(ortSrc, file), join(ortDest, file))
  }
}
console.log('ort: copied jspi + asyncify builds')

async function size(path) {
  try {
    return (await stat(path)).size
  } catch {
    return 0
  }
}

for (const [name, rev] of Object.entries(MODEL_REVISIONS)) {
  const model = `whisper-${name}`
  for (const file of MODEL_FILES) {
    const dest = join(root, 'public/models', model, file)
    if ((await size(dest)) > 0) continue
    await mkdir(dirname(dest), { recursive: true })
    const res = await fetch(`https://huggingface.co/onnx-community/${model}/resolve/${rev}/${file}`)
    if (!res.ok || !res.body) throw new Error(`download failed: ${model}/${file} (${res.status})`)
    await pipeline(Readable.fromWeb(res.body), createWriteStream(dest + '.part'))
    await rename(dest + '.part', dest)
    console.log(`models: ${model}/${file} (${((await size(dest)) / 1e6).toFixed(1)} MB)`)
  }
}
console.log('models: ready')
