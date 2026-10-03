#!/usr/bin/env python3
"""只读复现 macOS Finding 探测顺序并计时，不调用设置保存或资源扫描。
使用：python3 scripts/diagnose-finding.py [--runs 3]
这是独立诊断复现，不是应用内埋点；不统计 IPC、UI 等待或 setting 写入。
"""
import argparse
import json
import os
from pathlib import Path
import re
import selectors
import shlex
import shutil
import signal
import subprocess
import sys
import time
import uuid

HOME = Path.home()
RULES = Path(__file__).resolve().parents[1] / 'src/adapters/agent-discovery.json'


def probe(label, argv, timeout=3, env=None, marker=None):
    """实时标记区分启动、命令执行和退出；限制输出并终止超时进程组。"""
    start = time.monotonic()
    marks, data = {}, {'out': bytearray(), 'err': bytearray()}
    try:
        child = subprocess.Popen(argv, cwd=HOME, env=env, stdin=subprocess.DEVNULL,
                                 stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
    except OSError as error:
        print(f'  {label}: 启动失败 {type(error).__name__}', flush=True)
        return '', {}, False
    selector = selectors.DefaultSelector()
    for name, pipe in [('out', child.stdout), ('err', child.stderr)]:
        os.set_blocking(pipe.fileno(), False)
        selector.register(pipe, selectors.EVENT_READ, name)
    timed_out = False
    pending = ''
    while selector.get_map() or child.poll() is None:
        elapsed = time.monotonic() - start
        if elapsed >= timeout:
            timed_out = True
            try:
                os.killpg(child.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            break
        for key, _ in selector.select(min(.02, timeout - elapsed)):
            chunk = os.read(key.fileobj.fileno(), 8192)
            if not chunk:
                selector.unregister(key.fileobj)
                continue
            remaining = max(0, 65536 - len(data[key.data]))
            data[key.data].extend(chunk[:remaining])
            if marker and key.data == 'out':
                pending = (pending + chunk.decode(errors='replace'))[-65536:]
                while '\n' in pending:
                    line, pending = pending.split('\n', 1)
                    if line.startswith(marker + ':'):
                        name, _, value = line[len(marker) + 1:].partition(':')
                        marks[name] = (time.monotonic() - start, value)
    child.wait()
    selector.close()
    child.stdout.close()
    child.stderr.close()
    duration = time.monotonic() - start
    print(f'  {label}: {duration * 1000:.1f} ms / {"超时" if timed_out else "退出码 " + str(child.returncode)}', flush=True)
    completed = marks.get('exit') or marks.get('missing')
    if completed:
        print(f'    命令结果到进程结束/管道关闭: {(duration - completed[0]) * 1000:.1f} ms', flush=True)
    # 不回显 Shell 启动输出，避免泄露用户配置中的敏感信息。
    if data['err']:
        print(f'    stderr: {len(data["err"])} bytes（不回显内容）', flush=True)
    return data['out'].decode(errors='replace'), marks, not timed_out and child.returncode == 0


def launch(agent, rule):
    account = os.environ.get('USER', '')
    raw, _, _ = probe(f'{agent} 查询用户 Shell', ['/usr/bin/dscl', '.', '-read', f'/Users/{account}', 'UserShell'])
    shell = raw.removeprefix('UserShell:').strip() if raw.startswith('UserShell:') else os.environ.get('SHELL', '/bin/zsh')
    if not Path(shell).is_absolute() or not Path(shell).is_file():
        shell = '/bin/zsh'
    env = dict(HOME=str(HOME), USER=account, LOGNAME=account, SHELL=shell,
               PATH='/usr/bin:/bin:/usr/sbin:/sbin', TERM='dumb')
    env.update({key: os.environ[key] for key in ('TMPDIR', 'LANG', 'LC_ALL') if key in os.environ})
    marker = 'ageneat_' + uuid.uuid4().hex
    command = shlex.quote(rule['command'])
    args = ' '.join(map(shlex.quote, rule['args']))
    script = f'''printf '\\n{marker}:ready\\n'
ageneat_resolved=$(command -v {command}) || {{ printf '\\n{marker}:missing\\n'; exit 0; }}
printf '\\n{marker}:path:%s\\n{marker}:begin\\n' "$ageneat_resolved"
{command} {args}
ageneat_result=$?
printf '\\n{marker}:exit:%s\\n' "$ageneat_result"
'''
    output, marks, ok = probe(f'{agent} 默认命令（含 Shell 启动/退出）', [shell, '-lic', script], 8, env, marker)
    if 'ready' not in marks:
        print('    未到达 Shell 就绪标记；不能判定 CLI 是否可用')
    else:
        print(f'    Shell 准备: {marks["ready"][0] * 1000:.1f} ms')
        if 'missing' in marks:
            print(f'    命令查询: {(marks["missing"][0] - marks["ready"][0]) * 1000:.1f} ms / commandNotFound')
        if 'begin' in marks:
            print(f'    命令查询: {(marks["begin"][0] - marks["ready"][0]) * 1000:.1f} ms')
        if 'exit' in marks:
            body = output.split(marker + ':begin\n', 1)[-1].split(marker + ':exit:', 1)[0]
            valid = marks['exit'][1] == '0' and re.search(rule['versionPattern'], body) is not None
            print(f'    CLI 执行: {(marks["exit"][0] - marks["begin"][0]) * 1000:.1f} ms / {"available" if valid else "executionFailed"}')
        if not ok:
            print('    整体未正常结束；上方分阶段结果可用于识别退出阶段阻塞')
    return marks.get('path', (0, ''))[1]


def finding(rules):
    total = time.monotonic()
    for agent, rule in rules.items():
        start = time.monotonic()
        try:
            with os.scandir(HOME / rule['configDirectory']):
                pass
            status = 'found'
        except OSError as error:
            status = type(error).__name__
        print(f'  {agent} Config Root: {(time.monotonic()-start)*1000:.1f} ms / {status}')
    for agent, rule in rules.items():
        start = time.monotonic()
        resolved = launch(agent, rule['launch']) if rule.get('launch') else ''
        candidates = [Path(resolved)] if resolved.startswith('/') else []
        t = time.monotonic()
        candidates += [Path(path) for name in rule['commandNames'] if (path := shutil.which(name))]
        candidates += [Path(path).expanduser() for path in rule['cliPaths'] if not path.startswith('%')]
        print(f'  {agent} 本体候选收集: {(time.monotonic()-t)*1000:.1f} ms（继承当前进程 PATH）')
        desktops = {root / (name + '.app') for name in rule['desktopNames'] for root in (Path('/Applications'), HOME / 'Applications')}
        for bundle_id in rule['desktopBundleIds']:
            text, _, _ = probe(f'{agent} Spotlight', ['/usr/bin/mdfind', f"kMDItemCFBundleIdentifier == '{bundle_id}'"])
            desktops.update(Path(line) for line in text.splitlines() if line.startswith('/'))
            text, _, _ = probe(f'{agent} LaunchServices', ['/usr/bin/osascript', '-e', f'POSIX path of (path to application id "{bundle_id}")'])
            if text.strip().startswith('/'):
                desktops.add(Path(text.strip()))
        for path in sorted(desktops):
            plist = str(path / 'Contents/Info.plist')
            identity, _, ok = probe(f'{agent} 包身份 {path.name}', ['/usr/libexec/PlistBuddy', '-c', 'Print :CFBundleIdentifier', plist])
            if ok and identity.strip() in rule['desktopBundleIds']:
                probe(f'{agent} Desktop 版本', ['/usr/libexec/PlistBuddy', '-c', 'Print :CFBundleShortVersionString', plist])
                candidates += [path / relative for relative in rule['bundledCliPaths']]
        previous = None
        for path in candidates:
            if path == previous:
                continue
            previous = path
            if path.is_file() and os.access(path, os.X_OK):
                output, _, ok = probe(f'{agent} 本体版本 {path}', [str(path), '--version'])
                if ok and output.strip():
                    break
        print(f'  {agent} 小计: {(time.monotonic()-start)*1000:.1f} ms', flush=True)
    print(f'Finding 探测总耗时: {(time.monotonic()-total)*1000:.1f} ms', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--runs', type=int, default=1, choices=range(1, 11))
    options = parser.parse_args()
    if sys.platform != 'darwin':
        parser.error('此诊断脚本仅支持 macOS')
    rules = json.loads(RULES.read_text())
    print('只读诊断复现；不含 setting 写入、IPC、UI 等待。标记耗时为接收时间，存在调度误差。', flush=True)
    for index in range(options.runs):
        print(f'\n第 {index+1}/{options.runs} 轮', flush=True)
        finding(rules)
