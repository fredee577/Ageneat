import { defineConfig, type Connect } from 'vite'
import { brotliDecompressSync } from 'node:zlib'
import react from '@vitejs/plugin-react'
import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const assetRoot = new URL('./asset/', import.meta.url)

const serveModelsDev: Connect.NextHandleFunction = async (request, response, next) => {
  if (request.url?.split('?')[0] !== '/__models-dev-catalog') return next()
  try {
    const compressed = await readFile(new URL('./src-tauri/resources/models-dev/catalog.json.br', import.meta.url))
    response.setHeader('Content-Type', 'application/json')
    response.end(brotliDecompressSync(compressed))
  } catch (error) { next(error) }
}

export default defineConfig({
  plugins: [react(), {
    name: 'models-dev-preview',
    configureServer(server) { server.middlewares.use(serveModelsDev) },
    configurePreviewServer(server) { server.middlewares.use(serveModelsDev) },
  }, {
    name: 'bundle-static-assets',
    apply: 'build',
    async generateBundle() {
      // Preserve runtime /asset URLs in packaged builds. 保留安装版运行时的 /asset 路径。
      const files = await readdir(fileURLToPath(assetRoot), { recursive: true })
      for (const file of files) {
        if (!/\.(svg|png|webp|jpe?g|gif|ico)$/i.test(file)) continue
        this.emitFile({
          type: 'asset',
          fileName: `asset/${file.replaceAll('\\', '/')}`,
          source: await readFile(new URL(file.replaceAll('\\', '/'), assetRoot)),
        })
      }
    },
  }],
  clearScreen: false,
  css: {
    devSourcemap: true,
  },

  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
    watch: {
      // Rust files are watched by Tauri; avoid locked build artifacts. / Rust 文件由 Tauri 监听，避开被锁定的编译产物。
      ignored: ['**/src-tauri/**'],
    },
  },
})
