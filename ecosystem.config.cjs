const fs = require('node:fs');
const path = require('node:path');

const envPath = path.resolve(__dirname, '.env');
const fileEnv = {};
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const [key, ...parts] = line.split('=');
    if (key && parts.length) fileEnv[key.trim()] = parts.join('=').trim().replace(/^["']|["']$/g, '');
  }
}

const swarmhollerDir = fileEnv.SWARMHOLLER_DIR || '/opt/swarmholler';
const swarmhollerBin = path.join(swarmhollerDir, 'swarmholler');
const swarmhollerPort = String(fileEnv.SWARMHOLLER_PORT || '8743');
const swarmhollerApps = fs.existsSync(swarmhollerBin) ? [{
  name: 'seshat-swarmholler',
  cwd: swarmhollerDir,
  script: swarmhollerBin,
  interpreter: path.join(swarmhollerDir, '.venv/bin/python'),
  args: `--serve --port ${swarmhollerPort}`,
  env: { ...fileEnv, PYTHONUNBUFFERED: '1' },
  max_memory_restart: '500M',
  time: true,
}] : [];

module.exports = {
  apps: [{
    name: 'seshat-web',
    cwd: '/opt/packages/seshat',
    script: 'apps/web/dist/server/entry.mjs',
    env: {
      ...fileEnv,
      HOST: '127.0.0.1',
      PORT: '4331',
      NODE_ENV: 'production',
      AUTH_URL: 'https://seshat.zztt.org',
    },
    max_memory_restart: '500M',
    time: true,
  }, {
    name: 'seshat-worker',
    cwd: '/opt/packages/seshat',
    script: 'apps/worker/dist/index.js',
    env: { ...fileEnv, NODE_ENV: 'production', SESHAT_PYTHON: '/opt/packages/seshat/.venv/bin/python', OLLAMA_MODEL: 'qwen3:1.7b' },
    max_memory_restart: '2G',
    time: true,
  }, {
    name: 'seshat-zotero-sync',
    cwd: '/opt/packages/seshat',
    script: 'node_modules/tsx/dist/cli.mjs',
    args: 'scripts/zotero-sync-daemon.ts',
    env: { ...fileEnv, NODE_ENV: 'production', ZOTERO_SYNC_POLL_MS: fileEnv.ZOTERO_SYNC_POLL_MS || '60000' },
    max_memory_restart: '500M',
    time: true,
  }, ...swarmhollerApps],
};
