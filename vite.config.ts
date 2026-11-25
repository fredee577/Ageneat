import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const assetRoot = new URL('./asset/', import.meta.url)

export default defineConfig({
  plugins: [react(), {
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
