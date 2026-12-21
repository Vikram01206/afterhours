import { spawn } from 'node:child_process';

const isWin = process.platform === 'win32';
const pnpmCmd = isWin ? 'pnpm.cmd' : 'pnpm';

function run(name, args) {
  const child = spawn(pnpmCmd, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: isWin,
  });
  const prefix = `[${name}] `;
  child.stdout.on('data', (chunk) => process.stdout.write(prefix + String(chunk).replace(/\n(?!$)/g, `\n${prefix}`)));
  child.stderr.on('data', (chunk) => process.stderr.write(prefix + String(chunk).replace(/\n(?!$)/g, `\n${prefix}`)));
  child.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`${prefix}exited with code ${code}`);
    }
  });
  return child;
}

const server = run('server', ['--filter', '@afterhours/server', 'dev']);
const web = run('web', ['--filter', '@afterhours/web', 'dev']);

const shutdown = () => {
  server.kill('SIGTERM');
  web.kill('SIGTERM');
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
