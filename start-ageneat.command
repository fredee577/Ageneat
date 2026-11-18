#!/bin/zsh

# macOS 双击启动入口：安装缺失依赖后启动 Tauri 开发应用。
set -euo pipefail

project_dir="$(cd -- "$(dirname -- "$0")" && pwd)"
project_port="1420"

handle_exit() {
  local exit_code="$?"

  if (( exit_code != 0 )); then
    echo "\n启动失败，退出码：${exit_code}"
    read -r "?按回车键关闭此窗口…"
  fi
}

trap handle_exit EXIT

cd "$project_dir"

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1 || ! command -v cargo >/dev/null 2>&1; then
  echo "未检测到 Node.js、npm 或 Rust。请先安装项目开发环境。"
  exit 1
fi

if [[ ! -d node_modules ]]; then
  echo "正在安装前端依赖…"
  npm install
fi


if lsof -nP -iTCP:"$project_port" -sTCP:LISTEN >/dev/null 2>&1; then
  if curl --fail --silent "http://127.0.0.1:${project_port}" | grep --quiet '<title>Ageneat</title>'; then
    echo "检测到已运行的 Ageneat 前端服务，正在启动桌面窗口…"
    cd "$project_dir/src-tauri"
    cargo run
  else
    echo "端口 ${project_port} 正被其他程序占用，请关闭该程序后重试。"
    exit 1
  fi
else
  echo "正在启动 Ageneat…"
  npm run tauri dev
fi
