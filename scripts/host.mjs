import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join, resolve } from 'node:path';

const isWin = process.platform === 'win32';
const pnpmCmd = isWin ? 'pnpm.cmd' : 'pnpm';
const rootDir = process.cwd();
const port = Number(process.env.PORT || 4000);
const serverEntry = resolve(rootDir, 'server/dist/index.js');
const webEntry = resolve(rootDir, 'web/dist/index.html');
const shouldBuild = process.argv.includes('--build') || !existsSync(serverEntry) || !existsSync(webEntry);

function findCloudflared() {
  const probe = spawnSync(isWin ? 'where.exe' : 'which', ['cloudflared'], { encoding: 'utf8' });
  if (probe.status === 0 && probe.stdout.trim()) {
    return probe.stdout.trim().split(/\r?\n/)[0];
  }
  if (!isWin) return null;

  const staticCandidates = [
    'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
    'C:\\Program Files\\cloudflared\\cloudflared.exe',
    join(process.env.LOCALAPPDATA ?? '', 'cloudflared', 'cloudflared.exe'),
  ];
  for (const candidate of staticCandidates) {
    if (candidate && existsSync(candidate)) return candidate;
  }

  const wingetDir = join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WinGet', 'Packages');
  if (existsSync(wingetDir)) {
    for (const entry of readdirSync(wingetDir)) {
      if (!entry.toLowerCase().includes('cloudflared')) continue;
      const exe = join(wingetDir, entry, 'cloudflared.exe');
      if (existsSync(exe)) return exe;
    }
  }
  return null;
}

function getLanUrl() {
  const nets = networkInterfaces();
  for (const ifaces of Object.values(nets)) {
    for (const info of ifaces ?? []) {
      if (info.family === 'IPv4' && !info.internal) {
        return `http://${info.address}:${port}`;
      }
    }
  }
  return null;
}

async function waitForHealth(timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
      if (res.ok) return;
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  throw new Error(`Afterhours server did not respond on http://127.0.0.1:${port}/api/health`);
}

if (shouldBuild) {
  console.log('[host] Building Afterhours packages for production hosting...');
  const build = spawnSync(pnpmCmd, ['-r', 'build'], { cwd: rootDir, stdio: 'inherit', shell: isWin });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

const server = spawn(process.execPath, [serverEntry], {
  cwd: rootDir,
  env: {
    ...process.env,
    PORT: String(port),
    ENABLE_YOUTUBE_SEARCH: process.env.ENABLE_YOUTUBE_SEARCH ?? 'true',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

server.stdout.on('data', (chunk) => process.stdout.write(`[server] ${String(chunk)}`));
server.stderr.on('data', (chunk) => process.stderr.write(`[server] ${String(chunk)}`));

let tunnel = null;
const shutdown = () => {
  if (tunnel) tunnel.kill('SIGTERM');
  server.kill('SIGTERM');
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.on('exit', (code) => {
  console.error(`[server] exited (${code ?? 0})`);
  if (tunnel) tunnel.kill('SIGTERM');
  process.exit(code ?? 1);
});

await waitForHealth();
const lanUrl = getLanUrl();
console.log('');
console.log('==================================================================');
console.log('  AFTERHOURS LOCAL HOST READY (Full-Length Commercial Music)');
console.log(`  This PC:   http://localhost:${port}`);
if (lanUrl) console.log(`  Same WiFi: ${lanUrl}`);

const cfBin = findCloudflared();
if (!cfBin) {
  console.log('  Internet:  Install Cloudflare Tunnel once to share outside WiFi:');
  console.log('             winget install --id Cloudflare.cloudflared');
  console.log('==================================================================');
} else {
  console.log('  Tunnel:    Starting public HTTPS link via cloudflared...');
  console.log('==================================================================');
  tunnel = spawn(cfBin, ['tunnel', '--protocol', 'http2', '--url', `http://127.0.0.1:${port}`], {
    cwd: rootDir,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let announcedUrl = null;
  const checkTunnelOutput = (chunk) => {
    const text = String(chunk);
    const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
    if (match && !announcedUrl) {
      announcedUrl = match[0];
      console.log(`[tunnel] Assigned ${announcedUrl} — waiting for DNS propagation...`);
      void (async () => {
        const deadline = Date.now() + 30_000;
        let reachable = false;
        while (Date.now() < deadline) {
          try {
            const res = await fetch(`${announcedUrl}/api/health`, { signal: AbortSignal.timeout(3000) });
            if (res.ok) {
              reachable = true;
              break;
            }
          } catch {
            // Quick-tunnel DNS still propagating
          }
          await new Promise((r) => setTimeout(r, 2000));
        }
        console.log('');
        console.log('******************************************************************');
        console.log(`  SHARE THIS LINK WITH FRIENDS: ${announcedUrl}`);
        if (!reachable) {
          console.log('  (DNS still propagating — try opening it in 10–15 seconds.)');
        }
        console.log('  (Keep this window open while hosting. Press Ctrl+C to stop.)');
        console.log('******************************************************************');
        console.log('');
      })();
    }
  };
  tunnel.stdout.on('data', checkTunnelOutput);
  tunnel.stderr.on('data', checkTunnelOutput);
  tunnel.on('exit', (code) => {
    console.warn(`[tunnel] cloudflared exited (${code ?? 0}); local server remains active.`);
  });
}
