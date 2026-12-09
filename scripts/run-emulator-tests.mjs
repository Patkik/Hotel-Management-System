import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  let skipBuild = process.env.HMS_SKIP_BUILD === '1';
  let noReuse = false;
  let withFunctionsEmulator = false;
  const filterArgs = [];

  for (const arg of argv) {
    if (arg === '--skip-build') {
      skipBuild = true;
    } else if (arg === '--no-reuse') {
      noReuse = true;
    } else if (arg === '--with-functions-emulator') {
      withFunctionsEmulator = true;
    } else {
      filterArgs.push(arg);
    }
  }

  return { skipBuild, noReuse, withFunctionsEmulator, filterArgs };
}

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

function runAsync(cmd, args, cwd = rootDir, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      stdio: 'inherit',
      shell: process.platform === 'win32',
      env: buildCleanEnv(extraEnv),
    });
    child.once('error', reject);
    child.once('exit', (code) => {
      resolve(code ?? 1);
    });
  });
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

function isPortOpen(host, port, timeoutMs = 500) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let done = false;
    const finish = (open) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.once('timeout', () => finish(false));
    socket.connect(port, host);
  });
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
          setTimeout(attempt, 150);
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

async function buildWorkspaces(includeFunctions) {
  console.log('[test:emulator] Building @hms/revenue and @hms/domain in parallel...');
  const [revStatus, domStatus] = await Promise.all([
    runAsync('npm', ['run', 'build', '--workspace=@hms/revenue']),
    runAsync('npm', ['run', 'build', '--workspace=@hms/domain']),
  ]);
  if (revStatus !== 0) return revStatus;
  if (domStatus !== 0) return domStatus;

  if (!includeFunctions) {
    return 0;
  }

  console.log('[test:emulator] Building @hms/functions...');
  return runAsync('npm', ['run', 'build', '--workspace=@hms/functions']);
}

async function main() {
  const totalStart = Date.now();
  const { skipBuild, noReuse, withFunctionsEmulator, filterArgs } = parseArgs(
    process.argv.slice(2),
  );

  const javaCheck = spawnSync('java', ['-version'], {
    stdio: 'ignore',
    shell: process.platform === 'win32',
  });
  if (javaCheck.status !== 0) {
    console.error('[test:emulator] Java runtime is required for Firebase Firestore Emulator.');
    process.exit(1);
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

  if (!skipBuild) {
    const buildStatus = await buildWorkspaces(withFunctionsEmulator);
    if (buildStatus !== 0) {
      process.exit(buildStatus);
    }
  } else {
    console.log('[test:emulator] Skipping workspace builds (--skip-build).');
  }

  const requiredPorts = withFunctionsEmulator ? [8080, 9099, 5001] : [8080, 9099];
  const onlyServices = withFunctionsEmulator ? 'auth,firestore,functions' : 'auth,firestore';

  let emu = null;
  const portsOpen =
    !noReuse &&
    (await Promise.all(requiredPorts.map((port) => isPortOpen('127.0.0.1', port)))).every(Boolean);

  if (portsOpen) {
    console.log(
      `[test:emulator] Reusing running Firebase Emulators on ${requiredPorts.join('/')}.`,
    );
  } else {
    console.log(`[test:emulator] Starting Firebase Emulators (${onlyServices})...`);
    const emuEnv = buildCleanEnv({
      GCLOUD_PROJECT: 'demo-hms',
      FIREBASE_PROJECT: 'demo-hms',
      FUNCTIONS_DISCOVERY_TIMEOUT: '30',
      PAYMONGO_SECRET_KEY: '',
      PAYMONGO_WEBHOOK_SECRET: '',
      HMS_ALLOW_DEV_SIMULATOR: 'true',
    });

    emu = spawn(
      'npx',
      ['firebase', 'emulators:start', '--project', 'demo-hms', '--only', onlyServices],
      {
        cwd: rootDir,
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: process.platform === 'win32',
        detached: process.platform !== 'win32',
        env: emuEnv,
      },
    );
  }

  const cleanup = () => {
    if (emu) {
      killTree(emu);
    }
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
    if (emu) {
      await waitForEmulatorsReady(emu, 90000);
      await Promise.all(requiredPorts.map((port) => waitForPort('127.0.0.1', port, 15000)));
    }

    const vitestEnv = {
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
      FUNCTIONS_EMULATOR: 'true',
      GCLOUD_PROJECT: 'demo-hms',
      PAYMONGO_SECRET_KEY: '',
      PAYMONGO_WEBHOOK_SECRET: '',
      HMS_ALLOW_DEV_SIMULATOR: 'true',
      HMS_FUNCTIONS_IN_PROCESS: withFunctionsEmulator ? '0' : '1',
      HMS_INPROCESS_HTTP_PORT: '5099',
    };

    console.log(
      `[test:emulator] Running Vitest emulator suite${withFunctionsEmulator ? ' (HTTP Functions Emulator)' : ' (in-process handlers + Auth/Firestore emulators)'}${filterArgs.length > 0 ? ` [${filterArgs.join(' ')}]` : ''}...`,
    );
    const status = await runAsync(
      'npx',
      ['vitest', 'run', '--config', 'vitest.emulator.config.ts', ...filterArgs],
      rootDir,
      vitestEnv,
    );
    process.exitCode = status;
  } finally {
    cleanup();
    const totalElapsed = ((Date.now() - totalStart) / 1000).toFixed(2);
    console.log(`[test:emulator] Finished in ${totalElapsed}s (exit ${process.exitCode ?? 0}).`);
  }
}

main().catch((err) => {
  console.error('[test:emulator] Error:', err);
  process.exit(1);
});
