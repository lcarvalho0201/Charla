// Copies the ONNX Runtime WASM builds into public/ort/ so the GPU engine loads them from our own
// origin (works offline, no CDN). Only the two builds the app chooses between are copied:
// JSPI (17 MB, used where WebAssembly.Suspending exists) and asyncify (27 MB fallback).
import { copyFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = join(root, 'node_modules/onnxruntime-web/dist')
const dest = join(root, 'public/ort')

await mkdir(dest, { recursive: true })
for (const build of ['jspi', 'asyncify']) {
  for (const ext of ['mjs', 'wasm']) {
    const file = `ort-wasm-simd-threaded.${build}.${ext}`
    await copyFile(join(src, file), join(dest, file))
  }
}
console.log('ort: copied jspi + asyncify builds')
