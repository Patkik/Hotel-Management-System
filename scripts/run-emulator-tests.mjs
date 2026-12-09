import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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

function waitForPort(host, port, timeoutMs = 45000) {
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
  const javaCheck = spawnSync('java', ['-version'], {
    stdio: 'ignore',
    shell: process.platform === 'win32',
  });
  if (javaCheck.status !== 0) {
    console.error('[test:emulator] Java runtime is required for Firebase Firestore Emulator.');
    process.exit(1);
  }

  for (const ws of ['@hms/revenue', '@hms/domain', '@hms/functions']) {
    console.log(`[test:emulator] Building ${ws}...`);
    const status = runSync('npm', ['run', 'build', `--workspace=${ws}`]);
    if (status !== 0) {
      process.exit(status);
    }
  }

  const testFiles = [];
  const rulesTest = path.join(rootDir, 'tests', 'rules', 'firestore.rules.test.ts');
  if (fs.existsSync(rulesTest)) {
    testFiles.push('tests/rules/firestore.rules.test.ts');
  }
  const fnTestDir = path.join(rootDir, 'packages', 'functions', 'test');
  if (fs.existsSync(fnTestDir)) {
    const entries = fs.readdirSync(fnTestDir).filter((f) => f.endsWith('.test.ts'));
    if (entries.length > 0) {
      testFiles.push('packages/functions/test');
    }
  }
  if (testFiles.length === 0) {
    console.error('[test:emulator] No emulator test files found.');
    process.exit(1);
  }

  console.log('[test:emulator] Starting Firebase Emulators (auth, firestore, functions)...');
  const emuEnv = buildCleanEnv({
    GCLOUD_PROJECT: 'demo-hms',
    FIREBASE_PROJECT: 'demo-hms',
    FUNCTIONS_DISCOVERY_TIMEOUT: '30',
    PAYMONGO_SECRET_KEY: '',
    PAYMONGO_WEBHOOK_SECRET: '',
    HMS_ALLOW_DEV_SIMULATOR: 'true',
  });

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

  const cleanup = () => killTree(emu);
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

    console.log('[test:emulator] Running Vitest emulator suite...');
    const status = runSync(
      'npx',
      ['vitest', 'run', '--config', 'vitest.emulator.config.ts'],
      rootDir,
      {
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
        FUNCTIONS_EMULATOR: 'true',
        GCLOUD_PROJECT: 'demo-hms',
        PAYMONGO_SECRET_KEY: '',
        PAYMONGO_WEBHOOK_SECRET: '',
        HMS_ALLOW_DEV_SIMULATOR: 'true',
      },
    );
    process.exitCode = status;
  } finally {
    cleanup();
  }
}

main().catch((err) => {
  console.error('[test:emulator] Error:', err);
  process.exit(1);
});
