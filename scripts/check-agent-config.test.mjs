import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkAgentConfig } from './check-agent-config.mjs';

const tempDirs = [];

function makeTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hms-agent-check-'));
  tempDirs.push(dir);
  return dir;
}

function writeValidRepo(root) {
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# Agents\nContract.\n', 'utf8');
  const rulesDir = path.join(root, '.agents', 'rules');
  fs.mkdirSync(rulesDir, { recursive: true });
  for (let i = 1; i <= 5; i += 1) {
    fs.writeFileSync(
      path.join(rulesDir, `rule-${i}.md`),
      `# Rule ${i}\n\nKeep invariant ${i}.\nVerify with: npm run verify\n`,
      'utf8',
    );
  }
  const skillsDir = path.join(root, '.agents', 'skills');
  fs.mkdirSync(skillsDir, { recursive: true });
  for (let i = 1; i <= 6; i += 1) {
    const skillName = `skill-${i}`;
    const skillPath = path.join(skillsDir, skillName);
    fs.mkdirSync(skillPath, { recursive: true });
    fs.writeFileSync(
      path.join(skillPath, 'SKILL.md'),
      `---\nname: ${skillName}\ndescription: Use when testing skill ${i}.\n---\n\n# Skill ${i}\n`,
      'utf8',
    );
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('checkAgentConfig', () => {
  it('passes on a valid repository layout', () => {
    const dir = makeTempRepo();
    writeValidRepo(dir);
    expect(checkAgentConfig(dir)).toEqual({ errors: [] });
  });

  it('fails when AGENTS.md is missing or empty', () => {
    const dir = makeTempRepo();
    writeValidRepo(dir);
    fs.rmSync(path.join(dir, 'AGENTS.md'));
    const res = checkAgentConfig(dir);
    expect(res.errors.some((e) => e.includes('AGENTS.md'))).toBe(true);

    fs.writeFileSync(path.join(dir, 'AGENTS.md'), '   \n', 'utf8');
    const emptyRes = checkAgentConfig(dir);
    expect(emptyRes.errors.some((e) => e.includes('AGENTS.md'))).toBe(true);
  });

  it('fails when rules count is not 5', () => {
    const dir = makeTempRepo();
    writeValidRepo(dir);
    fs.rmSync(path.join(dir, '.agents', 'rules', 'rule-5.md'));
    const res = checkAgentConfig(dir);
    expect(res.errors.some((e) => e.includes('5'))).toBe(true);
  });

  it('fails when a rule exceeds 60 lines', () => {
    const dir = makeTempRepo();
    writeValidRepo(dir);
    const lines = Array.from({ length: 61 }, (_, i) => `Line ${i + 1}`);
    lines[60] = 'Verify with: npm run verify';
    fs.writeFileSync(path.join(dir, '.agents', 'rules', 'rule-1.md'), lines.join('\n'), 'utf8');
    const res = checkAgentConfig(dir);
    expect(res.errors.some((e) => e.includes('60'))).toBe(true);
  });

  it('fails when a rule is missing Verify with:', () => {
    const dir = makeTempRepo();
    writeValidRepo(dir);
    fs.writeFileSync(path.join(dir, '.agents', 'rules', 'rule-2.md'), '# Rule 2\nNo verify line.\n', 'utf8');
    const res = checkAgentConfig(dir);
    expect(res.errors.some((e) => e.includes('Verify with:'))).toBe(true);
  });

  it('fails when skills count is not 6', () => {
    const dir = makeTempRepo();
    writeValidRepo(dir);
    fs.rmSync(path.join(dir, '.agents', 'skills', 'skill-6'), { recursive: true, force: true });
    const res = checkAgentConfig(dir);
    expect(res.errors.some((e) => e.includes('6'))).toBe(true);
  });

  it('fails when a skill has 120 or more lines', () => {
    const dir = makeTempRepo();
    writeValidRepo(dir);
    const bodyLines = Array.from({ length: 116 }, (_, i) => `Line ${i + 1}`).join('\n');
    fs.writeFileSync(
      path.join(dir, '.agents', 'skills', 'skill-1', 'SKILL.md'),
      `---\nname: skill-1\ndescription: Use when testing.\n---\n${bodyLines}\n`,
      'utf8',
    );
    const res = checkAgentConfig(dir);
    expect(res.errors.some((e) => e.includes('120'))).toBe(true);
  });

  it('fails when skill frontmatter is missing or invalid', () => {
    const dir = makeTempRepo();
    writeValidRepo(dir);
    fs.writeFileSync(
      path.join(dir, '.agents', 'skills', 'skill-1', 'SKILL.md'),
      '# No frontmatter\n',
      'utf8',
    );
    const res1 = checkAgentConfig(dir);
    expect(res1.errors.length).toBeGreaterThan(0);

    fs.writeFileSync(
      path.join(dir, '.agents', 'skills', 'skill-1', 'SKILL.md'),
      `---\nname: wrong-name\ndescription: \n---\n# Body\n`,
      'utf8',
    );
    const res2 = checkAgentConfig(dir);
    expect(res2.errors.some((e) => e.includes('name'))).toBe(true);
    expect(res2.errors.some((e) => e.includes('description'))).toBe(true);
  });

  it('passes validation on the real repository root', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..');
    expect(checkAgentConfig(repoRoot)).toEqual({ errors: [] });
  });
});
