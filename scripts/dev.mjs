import { spawn } from 'node:child_process';

const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

const procs = [
  spawn(npmCmd, ['run', 'server'], { stdio: 'inherit' }),
  spawn(npmCmd, ['run', 'dev'], { stdio: 'inherit' }),
];

let exiting = false;
function shutdown(code = 0) {
  if (exiting) return;
  exiting = true;
  for (const p of procs) {
    if (!p.killed) {
      try {
        p.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
  }
  process.exit(code);
}

for (const p of procs) {
  p.on('exit', (code) => {
    if (!exiting) shutdown(code ?? 0);
  });
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
