import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const steps = [
  { name: 'check:agent', args: ['run', 'check:agent'] },
  { name: 'lint', args: ['run', 'lint'] },
  { name: 'typecheck', args: ['run', 'typecheck'] },
  { name: 'test', args: ['test'] },
  { name: 'build', args: ['run', 'build'] },
];

for (const step of steps) {
  console.log(`\n==> [verify] Running npm ${step.args.join(' ')}`);
  const res = spawnSync('npm', step.args, {
    cwd: rootDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: process.env,
  });
  if (res.error) {
    console.error(`[verify] Failed to launch ${step.name}:`, res.error.message);
    process.exit(1);
  }
  if (res.status !== 0) {
    console.error(`[verify] Step "${step.name}" failed with exit code ${res.status ?? 1}`);
    process.exit(res.status ?? 1);
  }
}

console.log('\n==> [verify] All verification steps passed.');
