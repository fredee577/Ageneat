import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
// 保留 macOS 启动行为；Windows 直接使用 Tauri CLI，无需 Shell。 / Preserve macOS startup; launch the Tauri CLI directly on Windows.
const command = process.platform === 'win32' ? process.execPath : 'zsh'
const args = process.platform === 'win32'
  ? [fileURLToPath(new URL('../node_modules/@tauri-apps/cli/tauri.js', import.meta.url)), 'dev']
  : [fileURLToPath(new URL('../start-ageneat.command', import.meta.url))]
const child = spawn(command, args, { cwd: root, stdio: 'inherit' })
child.on('error', error => { console.error(error.message); process.exitCode = 1 })
child.on('exit', code => { process.exitCode = code ?? 1 })
