import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function runTask(name, args) {
  const startedAt = Date.now();
  return new Promise((resolve) => {
    const child = spawn('npm', args, {
      cwd: rootDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
      env: process.env,
    });

    const chunks = [];
    child.stdout?.on('data', (chunk) => chunks.push(chunk));
    child.stderr?.on('data', (chunk) => chunks.push(chunk));

    child.once('error', (err) => {
      const elapsed = ((Date.now() - startedAt) / 1000).toFixed(2);
      console.error(`\n[verify] FAIL ${name} (${elapsed}s): ${err.message}`);
      resolve({ name, ok: false, code: 1 });
    });

    child.once('exit', (code) => {
      const elapsed = ((Date.now() - startedAt) / 1000).toFixed(2);
      const exitCode = code ?? 1;
      if (exitCode === 0) {
        console.log(`[verify] PASS ${name} (${elapsed}s)`);
        resolve({ name, ok: true, code: 0 });
      } else {
        console.error(`\n[verify] FAIL ${name} (exit ${exitCode}, ${elapsed}s)`);
        const output = Buffer.concat(chunks).toString('utf8').trim();
        if (output) {
          console.error(output);
        }
        resolve({ name, ok: false, code: exitCode });
      }
    });
  });
}

async function main() {
  const totalStart = Date.now();
  console.log('==> [verify] Running parallel verification DAG...');

  const checkAgentPromise = runTask('check:agent', ['run', 'check:agent']);
  const lintPromise = runTask('lint', ['run', 'lint']);
  const testPromise = runTask('test', ['test']);

  const tier1BuildsPromise = Promise.all([
    runTask('build:@hms/revenue', ['run', 'build', '--workspace=@hms/revenue']),
    runTask('build:@hms/domain', ['run', 'build', '--workspace=@hms/domain']),
  ]);

  const buildChainPromise = (async () => {
    const tier1 = await tier1BuildsPromise;
    if (tier1.some((r) => !r.ok)) {
      return tier1;
    }

    const tier2 = await Promise.all([
      runTask('build:@hms/functions', ['run', 'build', '--workspace=@hms/functions']),
      runTask('typecheck:@hms/web', ['run', 'typecheck', '--workspace=@hms/web']),
    ]);
    if (tier2.some((r) => !r.ok)) {
      return [...tier1, ...tier2];
    }

    const webBuild = await runTask('build:@hms/web', ['run', 'build', '--workspace=@hms/web']);
    return [...tier1, ...tier2, webBuild];
  })();

  const [checkAgentRes, lintRes, testRes, buildResults] = await Promise.all([
    checkAgentPromise,
    lintPromise,
    testPromise,
    buildChainPromise,
  ]);

  const allResults = [checkAgentRes, lintRes, testRes, ...buildResults];
  const failed = allResults.find((r) => !r.ok);
  const totalElapsed = ((Date.now() - totalStart) / 1000).toFixed(2);

  if (failed) {
    console.error(`\n==> [verify] Verification failed after ${totalElapsed}s.`);
    process.exit(failed.code || 1);
  }

  console.log(`\n==> [verify] All verification steps passed in ${totalElapsed}s.`);
}

main().catch((err) => {
  console.error('[verify] Unexpected error:', err);
  process.exit(1);
});
