import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function countLines(content) {
  if (content.length === 0) return 0;
  return content.replace(/\r\n/g, '\n').split('\n').length;
}

function parseFrontmatter(content) {
  const normalized = content.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    return null;
  }
  const endIdx = normalized.indexOf('\n---\n', 4);
  const altEndIdx = endIdx === -1 ? normalized.indexOf('\n---', 4) : endIdx;
  if (altEndIdx === -1) {
    return null;
  }
  const rawBlock = normalized.slice(4, altEndIdx);
  const fields = {};
  for (const line of rawBlock.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) continue;
    const key = trimmed.slice(0, colonIdx).trim();
    let value = trimmed.slice(colonIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1).trim();
    }
    fields[key] = value;
  }
  return fields;
}

/**
 * Validates AGENTS.md, .agents/rules/*.md, and .agents/skills/<name>/SKILL.md.
 * @param {string} rootDir
 * @returns {{ errors: string[] }}
 */
export function checkAgentConfig(rootDir) {
  const errors = [];

  const agentsPath = path.join(rootDir, 'AGENTS.md');
  if (!fs.existsSync(agentsPath)) {
    errors.push('Missing AGENTS.md at repository root.');
  } else {
    const agentsContent = fs.readFileSync(agentsPath, 'utf8');
    if (agentsContent.trim().length === 0) {
      errors.push('AGENTS.md must not be empty.');
    }
  }

  const rulesDir = path.join(rootDir, '.agents', 'rules');
  if (!fs.existsSync(rulesDir)) {
    errors.push('Missing .agents/rules directory.');
  } else {
    const ruleFiles = fs
      .readdirSync(rulesDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => entry.name)
      .sort();

    if (ruleFiles.length !== 5) {
      errors.push(`Expected exactly 5 rule files in .agents/rules, found ${ruleFiles.length}.`);
    }

    for (const fileName of ruleFiles) {
      const fullPath = path.join(rulesDir, fileName);
      const content = fs.readFileSync(fullPath, 'utf8');
      const lineCount = countLines(content);
      if (lineCount > 60) {
        errors.push(`.agents/rules/${fileName} exceeds 60 lines (${lineCount} lines).`);
      }
      if (!/^Verify with:\s+\S+/m.test(content)) {
        errors.push(`.agents/rules/${fileName} is missing a "Verify with: <command>" line.`);
      }
    }
  }

  const skillsDir = path.join(rootDir, '.agents', 'skills');
  if (!fs.existsSync(skillsDir)) {
    errors.push('Missing .agents/skills directory.');
  } else {
    const skillDirs = fs
      .readdirSync(skillsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();

    if (skillDirs.length !== 6) {
      errors.push(`Expected exactly 6 skill directories in .agents/skills, found ${skillDirs.length}.`);
    }

    for (const dirName of skillDirs) {
      const skillFile = path.join(skillsDir, dirName, 'SKILL.md');
      if (!fs.existsSync(skillFile)) {
        errors.push(`Missing .agents/skills/${dirName}/SKILL.md.`);
        continue;
      }
      const content = fs.readFileSync(skillFile, 'utf8');
      const lineCount = countLines(content);
      if (lineCount >= 120) {
        errors.push(`.agents/skills/${dirName}/SKILL.md must be < 120 lines (${lineCount} lines).`);
      }
      const fm = parseFrontmatter(content);
      if (!fm) {
        errors.push(`.agents/skills/${dirName}/SKILL.md is missing valid --- YAML frontmatter.`);
        continue;
      }
      if (fm.name !== dirName) {
        errors.push(
          `.agents/skills/${dirName}/SKILL.md frontmatter name "${fm.name ?? ''}" must match folder "${dirName}".`,
        );
      }
      if (!fm.description || fm.description.trim().length === 0) {
        errors.push(`.agents/skills/${dirName}/SKILL.md frontmatter description must be non-empty.`);
      }
    }
  }

  return { errors };
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  const result = checkAgentConfig(process.cwd());
  if (result.errors.length > 0) {
    for (const err of result.errors) {
      console.error(`[check:agent] ERROR: ${err}`);
    }
    process.exit(1);
  }
  console.log('[check:agent] OK: AGENTS.md, 5 rules, and 6 skills verified.');
}
