import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config'

export default mergeConfig(viteConfig, defineConfig({
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/test/setup.ts'],
    // 限制并发转换，避免大型 AppShell 导入在 Windows 上争用资源。 / Bound transform concurrency to avoid resource contention during AppShell imports on Windows.
    maxWorkers: 4,
  },
}))
