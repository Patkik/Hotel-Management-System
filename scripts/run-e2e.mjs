import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webDir = path.join(rootDir, 'apps', 'web');

function buildCleanEnv(extraEnv = {}) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(http|https|all)_proxy$/i.test(key)) {
      delete env[key];
    }
  }
  env.NO_PROXY = '127.0.0.1,localhost,169.254.169.254';
  env.no_proxy = '127.0.0.1,localhost,169.254.169.254';
  env.NO_GCE_CHECK = 'true';
  env.METADATA_SERVER_DETECTION = 'none';
  return { ...env, ...extraEnv };
}

function runSync(cmd, args, cwd = rootDir, extraEnv = {}) {
  const res = spawnSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: buildCleanEnv(extraEnv),
  });
  if (res.error) {
    throw res.error;
  }
  return res.status ?? 1;
}

function killTree(child) {
  if (!child || child.pid == null) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      shell: false,
    });
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      try {
        child.kill('SIGTERM');
      } catch {
        // already exited
      }
    }
  }
}

function waitForPort(host, port, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = new net.Socket();
      socket.setTimeout(1000);
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      const onFail = () => {
        socket.destroy();
        if (Date.now() > deadline) {
          reject(new Error(`Timed out waiting for ${host}:${port}`));
        } else {
          setTimeout(attempt, 400);
        }
      };
      socket.once('error', onFail);
      socket.once('timeout', onFail);
      socket.connect(port, host);
    };
    attempt();
  });
}

async function waitForHttp(url, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Timed out waiting for HTTP ${url}`);
}

function waitForEmulatorsReady(emu, timeoutMs = 90000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let combined = '';
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('Timed out waiting for Firebase Emulators to become ready'));
      }
    }, timeoutMs);

    const onChunk = (chunk, targetStream) => {
      const text = chunk.toString('utf8');
      targetStream.write(text);
      combined = (combined + text).slice(-16384);
      if (!settled && combined.includes('Failed to load function definition')) {
        settled = true;
        clearTimeout(timer);
        reject(new Error('Firebase Functions Emulator failed to load function definitions'));
      }
      if (!settled && combined.includes('All emulators ready!')) {
        settled = true;
        clearTimeout(timer);
        resolve();
      }
    };

    emu.stdout?.on('data', (chunk) => onChunk(chunk, process.stdout));
    emu.stderr?.on('data', (chunk) => onChunk(chunk, process.stderr));
    emu.once('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Firebase Emulators exited prematurely with code ${code ?? 1}`));
      }
    });
  });
}

async function main() {
  for (const key of Object.keys(process.env)) {
    if (/^(http|https|all)_proxy$/i.test(key)) {
      delete process.env[key];
    }
  }
  process.env.NO_PROXY = '127.0.0.1,localhost,169.254.169.254';
  process.env.no_proxy = '127.0.0.1,localhost,169.254.169.254';

  const javaCheck = spawnSync('java', ['-version'], {
    stdio: 'ignore',
    shell: process.platform === 'win32',
  });
  if (javaCheck.status !== 0) {
    console.error('[e2e] Java runtime is required for Firebase Firestore Emulator.');
    process.exit(1);
  }

  const webEnv = {
    NEXT_PUBLIC_USE_EMULATORS: 'true',
    NEXT_PUBLIC_FIREBASE_API_KEY: 'demo-api-key',
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: 'demo-hms.firebaseapp.com',
    NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'demo-hms',
    NEXT_PUBLIC_FIREBASE_APP_ID: '1:000000000000:web:demo',
  };

  for (const ws of ['@hms/revenue', '@hms/domain', '@hms/functions', '@hms/web']) {
    console.log(`[e2e] Building ${ws}...`);
    const status = runSync('npm', ['run', 'build', `--workspace=${ws}`], rootDir, webEnv);
    if (status !== 0) {
      process.exit(status);
    }
  }

  const emuEnv = buildCleanEnv({
    GCLOUD_PROJECT: 'demo-hms',
    FIREBASE_PROJECT: 'demo-hms',
    FUNCTIONS_DISCOVERY_TIMEOUT: '30',
    PAYMONGO_SECRET_KEY: '',
    PAYMONGO_WEBHOOK_SECRET: '',
    HMS_ALLOW_DEV_SIMULATOR: 'true',
  });

  console.log('[e2e] Starting Firebase Emulators (auth, firestore, functions)...');
  const emu = spawn(
    'npx',
    ['firebase', 'emulators:start', '--project', 'demo-hms', '--only', 'auth,firestore,functions'],
    {
      cwd: rootDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
      detached: process.platform !== 'win32',
      env: emuEnv,
    },
  );

  let webProc = null;
  const cleanup = () => {
    killTree(webProc);
    killTree(emu);
  };

  process.on('SIGINT', () => {
    cleanup();
    process.exit(130);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(143);
  });

  try {
    await waitForEmulatorsReady(emu, 90000);
    await Promise.all([
      waitForPort('127.0.0.1', 8080, 15000),
      waitForPort('127.0.0.1', 9099, 15000),
      waitForPort('127.0.0.1', 5001, 15000),
    ]);

    console.log('[e2e] Starting Next.js server on port 3000...');
    webProc = spawn('npx', ['next', 'start', '-p', '3000'], {
      cwd: webDir,
      stdio: 'inherit',
      shell: process.platform === 'win32',
      detached: process.platform !== 'win32',
      env: buildCleanEnv(webEnv),
    });

    await waitForHttp('http://127.0.0.1:3000/login', 60000);

    console.log('[e2e] Running Playwright tests...');
    const status = runSync('npx', ['playwright', 'test'], webDir, {
      ...webEnv,
      PLAYWRIGHT_BASE_URL: 'http://127.0.0.1:3000',
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
      FUNCTIONS_EMULATOR: 'true',
      GCLOUD_PROJECT: 'demo-hms',
    });
    process.exitCode = status;
  } finally {
    cleanup();
  }
}

main().catch((err) => {
  console.error('[e2e] Error:', err);
  process.exit(1);
});
