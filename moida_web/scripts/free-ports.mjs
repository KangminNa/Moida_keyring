// 개발 포트를 쓰고 있는 "이 프로젝트의" 이전 프로세스를 끈다 (npm run dev 시작 전, npm run stop).
// 다른 프로그램이 포트를 쓰고 있으면 끄지 않고 알려 주기만 한다.
// macOS·Linux (lsof 필요)

import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');   // moida_web
const PORTS = [
  [8787, '앱 API'],
  [8788, '관리자 API'],
  [5173, '앱 화면'],
  [5174, '관리자 화면'],
];

const run = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return '';
  }
};

const listeners = (port) => [...new Set(run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t']).split('\n').filter(Boolean))];
const cwdOf = (pid) => (run('lsof', ['-a', '-p', pid, '-d', 'cwd', '-Fn']).split('\n').find((l) => l.startsWith('n')) ?? 'n').slice(1);
const commandOf = (pid) => run('ps', ['-o', 'command=', '-p', pid]).trim();

let blocked = false;
const killed = [];

for (const [port, label] of PORTS) {
  for (const pid of listeners(port)) {
    const cwd = cwdOf(pid);
    const cmd = commandOf(pid);
    if (cwd === ROOT || cwd.startsWith(`${ROOT}/`)) {
      process.kill(Number(pid), 'SIGTERM');
      killed.push(`${label}(:${port}) PID ${pid}`);
    } else {
      blocked = true;
      console.error(`[ports] :${port}(${label})를 다른 프로그램이 쓰고 있어 끄지 않았습니다 — PID ${pid} ${cmd.slice(0, 80)}`);
    }
  }
}

if (killed.length) {
  console.log(`[ports] 이전에 실행 중이던 프로세스를 껐습니다: ${killed.join(', ')}`);
  // 포트가 풀릴 때까지 최대 3초 대기
  const until = Date.now() + 3000;
  while (Date.now() < until && PORTS.some(([p]) => listeners(p).some((pid) => cwdOf(pid).startsWith(ROOT)))) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
  }
}

if (blocked) {
  console.error('[ports] 위 프로그램을 직접 끄거나, .env에서 포트를 바꾼 뒤 다시 실행하세요.');
  process.exit(1);
}
