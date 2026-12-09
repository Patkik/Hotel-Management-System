import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webDir = path.join(rootDir, 'apps', 'web');

function parseArgs(argv) {
  let skipBuild = process.env.HMS_SKIP_BUILD === '1';
  let clean = false;
  let fast = false;
  let noReuse = false;
  const playwrightArgs = [];

  for (const arg of argv) {
    if (arg === '--skip-build') {
      skipBuild = true;
    } else if (arg === '--clean') {
      clean = true;
    } else if (arg === '--fast') {
      fast = true;
    } else if (arg === '--no-reuse') {
      noReuse = true;
    } else {
      playwrightArgs.push(arg);
    }
  }

  return { skipBuild, clean, fast, noReuse, playwrightArgs };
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

function allocateFreePort(host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, host, () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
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

async function isHttpReady(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1000) });
    return res.status < 500;
  } catch {
    return false;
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

async function waitForHttp(url, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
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

async function buildFunctionsDeps(webEnv) {
  console.log('[e2e] Building @hms/revenue and @hms/domain in parallel...');
  const [revStatus, domStatus] = await Promise.all([
    runAsync('npm', ['run', 'build', '--workspace=@hms/revenue'], rootDir, webEnv),
    runAsync('npm', ['run', 'build', '--workspace=@hms/domain'], rootDir, webEnv),
  ]);
  if (revStatus !== 0) return revStatus;
  if (domStatus !== 0) return domStatus;

  console.log('[e2e] Building @hms/functions...');
  return runAsync('npm', ['run', 'build', '--workspace=@hms/functions'], rootDir, webEnv);
}

async function main() {
  const totalStart = Date.now();
  const { skipBuild, clean, fast, noReuse, playwrightArgs } = parseArgs(process.argv.slice(2));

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

  const useIsolatedPorts = !skipBuild;
  const authPort = useIsolatedPorts ? await allocateFreePort('127.0.0.1') : 9099;
  const firestorePort = useIsolatedPorts ? await allocateFreePort('127.0.0.1') : 8080;
  const firestoreWsPort = useIsolatedPorts ? await allocateFreePort('127.0.0.1') : 9150;
  const functionsPort = useIsolatedPorts ? await allocateFreePort('127.0.0.1') : 5001;

  const webEnv = {
    NEXT_DIST_DIR: '.next-e2e',
    NEXT_PUBLIC_USE_EMULATORS: 'true',
    NEXT_PUBLIC_FIREBASE_API_KEY: 'demo-api-key',
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: 'demo-hms.firebaseapp.com',
    NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'demo-hms',
    NEXT_PUBLIC_FIREBASE_APP_ID: '1:000000000000:web:demo',
    NEXT_PUBLIC_AUTH_EMULATOR_PORT: String(authPort),
    NEXT_PUBLIC_FIRESTORE_EMULATOR_PORT: String(firestorePort),
    NEXT_PUBLIC_FUNCTIONS_EMULATOR_PORT: String(functionsPort),
    HMS_FUNCTIONS_BASE_URL: `http://127.0.0.1:${functionsPort}/demo-hms/us-central1`,
  };

  if (clean || !skipBuild) {
    fs.rmSync(path.join(webDir, '.next-e2e'), { recursive: true, force: true });
  }

  if (!skipBuild) {
    const fnDepsStatus = await buildFunctionsDeps(webEnv);
    if (fnDepsStatus !== 0) {
      process.exit(fnDepsStatus);
    }
  } else {
    console.log('[e2e] Skipping workspace builds (--skip-build).');
  }

  const port3000Open = await isPortOpen('127.0.0.1', 3000);
  const canReuseServer =
    skipBuild && !noReuse && port3000Open && (await isHttpReady('http://127.0.0.1:3000/login'));
  const e2ePort = useIsolatedPorts
    ? await allocateFreePort('127.0.0.1')
    : canReuseServer || !port3000Open
      ? 3000
      : await allocateFreePort('127.0.0.1');
  const e2eBaseUrl = `http://127.0.0.1:${e2ePort}`;
  const inspectPort = await allocateFreePort('127.0.0.1');

  const emuEnv = buildCleanEnv({
    GCLOUD_PROJECT: 'demo-hms',
    FIREBASE_PROJECT: 'demo-hms',
    FUNCTIONS_DISCOVERY_TIMEOUT: '60',
    PAYMONGO_SECRET_KEY: '',
    PAYMONGO_WEBHOOK_SECRET: '',
    HMS_ALLOW_DEV_SIMULATOR: 'true',
    APP_BASE_URL: e2eBaseUrl,
  });

  let emu = null;
  let tmpFirebaseConfigPath = null;
  const emuPortsOpen =
    !useIsolatedPorts &&
    !noReuse &&
    (
      await Promise.all([
        isPortOpen('127.0.0.1', firestorePort),
        isPortOpen('127.0.0.1', authPort),
        isPortOpen('127.0.0.1', functionsPort),
      ])
    ).every(Boolean);

  let ensureEmulatorsReadyPromise;
  if (emuPortsOpen) {
    console.log('[e2e] Reusing running Firebase Emulators on 8080/9099/5001.');
    ensureEmulatorsReadyPromise = Promise.resolve();
  } else {
    const emuArgs = [
      'firebase',
      'emulators:start',
      '--project',
      'demo-hms',
      '--only',
      'auth,firestore,functions',
      '--inspect-functions',
      String(inspectPort),
    ];
    if (useIsolatedPorts) {
      const baseFirebaseConfig = JSON.parse(
        fs.readFileSync(path.join(rootDir, 'firebase.json'), 'utf8'),
      );
      tmpFirebaseConfigPath = path.join(rootDir, `.firebase-e2e-${process.pid}.json`);
      fs.writeFileSync(
        tmpFirebaseConfigPath,
        JSON.stringify(
          {
            ...baseFirebaseConfig,
            emulators: {
              ...(baseFirebaseConfig.emulators ?? {}),
              auth: { port: authPort },
              functions: { port: functionsPort },
              firestore: { port: firestorePort, websocketPort: firestoreWsPort },
              ui: { enabled: false },
            },
          },
          null,
          2,
        ),
        'utf8',
      );
      emuArgs.push('--config', path.basename(tmpFirebaseConfigPath));
    }

    console.log(
      `[e2e] Starting Firebase Emulators (auth:${authPort}, firestore:${firestorePort}, functions:${functionsPort})...`,
    );
    emu = spawn('npx', emuArgs, {
      cwd: rootDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
      detached: process.platform !== 'win32',
      env: emuEnv,
    });

    ensureEmulatorsReadyPromise = (async () => {
      await waitForEmulatorsReady(emu, 90000);
      await Promise.all([
        waitForPort('127.0.0.1', firestorePort, 15000),
        waitForPort('127.0.0.1', authPort, 15000),
        waitForPort('127.0.0.1', functionsPort, 15000),
      ]);
    })();
  }

  let webProc = null;
  const cleanup = () => {
    if (webProc) killTree(webProc);
    if (emu) killTree(emu);
    if (tmpFirebaseConfigPath) {
      fs.rmSync(tmpFirebaseConfigPath, { force: true });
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
    if (!skipBuild) {
      console.log('[e2e] Building @hms/web in parallel with emulator startup...');
      const [webBuildStatus] = await Promise.all([
        runAsync('npm', ['run', 'build', '--workspace=@hms/web'], rootDir, webEnv),
        ensureEmulatorsReadyPromise,
      ]);
      if (webBuildStatus !== 0) {
        process.exitCode = webBuildStatus;
        return;
      }
    } else {
      await ensureEmulatorsReadyPromise;
    }

    const buildIdPath = path.join(webDir, '.next-e2e', 'BUILD_ID');
    if (!fs.existsSync(buildIdPath)) {
      console.error(`[e2e] Missing Next.js build at ${buildIdPath}`);
      process.exitCode = 1;
      return;
    }

    if (canReuseServer) {
      console.log('[e2e] Reusing running Next.js server on port 3000.');
    } else {
      const nextBin = path.join(rootDir, 'node_modules', 'next', 'dist', 'bin', 'next');
      console.log(`[e2e] Starting Next.js server on ${e2eBaseUrl}...`);
      webProc = spawn(
        process.execPath,
        [nextBin, 'start', '-H', '127.0.0.1', '-p', String(e2ePort), webDir],
        {
          cwd: webDir,
          stdio: 'inherit',
          shell: false,
          detached: process.platform !== 'win32',
          env: buildCleanEnv(webEnv),
        },
      );

      await waitForHttp(`${e2eBaseUrl}/login`, 60000);
    }

    console.log(
      `[e2e] Running Playwright tests${fast ? ' (--fast: skipping Axe checks)' : ''}...`,
    );
    const status = await runAsync('npx', ['playwright', 'test', ...playwrightArgs], webDir, {
      ...webEnv,
      PLAYWRIGHT_BASE_URL: e2eBaseUrl,
      FIRESTORE_EMULATOR_HOST: `127.0.0.1:${firestorePort}`,
      FIREBASE_AUTH_EMULATOR_HOST: `127.0.0.1:${authPort}`,
      FUNCTIONS_EMULATOR: 'true',
      GCLOUD_PROJECT: 'demo-hms',
      ...(fast ? { HMS_E2E_SKIP_A11Y: '1' } : {}),
    });
    process.exitCode = status;
  } finally {
    cleanup();
    const totalElapsed = ((Date.now() - totalStart) / 1000).toFixed(2);
    console.log(`[e2e] Finished in ${totalElapsed}s (exit ${process.exitCode ?? 0}).`);
  }
}

main().catch((err) => {
  console.error('[e2e] Error:', err);
  process.exit(1);
});
