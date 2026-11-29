#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CANONICAL = 'web/profile-viewer/';
const MIRROR = 'aep-prototypes/AEP Profile/03 Profile Viewer/public/';

export function changedPaths(root, base, run = execFileSync) {
  if (!base || base.startsWith('-')) throw new Error('A valid Git base revision is required.');
  const options = { cwd: root, encoding: 'utf8' };
  const diff = run('git', ['diff', '--name-only', '--no-renames', '-z', base, '--', CANONICAL, MIRROR], options);
  const untracked = run('git', ['ls-files', '--others', '--exclude-standard', '-z', '--', CANONICAL, MIRROR], options);
  return [...new Set((diff + untracked).split('\0').filter(Boolean))];
}

function entry(file) {
  try {
    return fs.lstatSync(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export function mirrorDifferences(root, files) {
  const relativePaths = new Set();
  for (const file of files) {
    if (file.startsWith(CANONICAL)) relativePaths.add(file.slice(CANONICAL.length));
    if (file.startsWith(MIRROR)) relativePaths.add(file.slice(MIRROR.length));
  }
  const differences = [];
  for (const relativePath of relativePaths) {
    const canonical = path.join(root, CANONICAL, relativePath);
    const mirror = path.join(root, MIRROR, relativePath);
    const source = entry(canonical);
    const target = entry(mirror);
    if (!source && !target) continue;
    if (!source || !target) {
      differences.push(relativePath);
    } else if (source.isSymbolicLink() && target.isSymbolicLink()) {
      if (fs.readlinkSync(canonical) !== fs.readlinkSync(mirror)) differences.push(relativePath);
    } else if (source.isFile() && target.isFile()) {
      if ((source.mode & 0o111) !== (target.mode & 0o111) ||
        !fs.readFileSync(canonical).equals(fs.readFileSync(mirror))) differences.push(relativePath);
    } else {
      differences.push(relativePath);
    }
  }
  return differences.sort();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  try {
    const base = process.env.PROFILE_VIEWER_MIRROR_BASE || 'origin/main';
    const differences = mirrorDifferences(root, changedPaths(root, base));
    if (differences.length) {
      console.error('Profile Viewer mirror differs for changed paths:\n' + differences.join('\n'));
      console.error('Review and sync web/profile-viewer/ to the Express mirror before merging.');
      process.exitCode = 1;
    } else {
      console.log('Profile Viewer mirror matches for changed paths.');
    }
  } catch (error) {
    console.error('Could not verify Profile Viewer mirror:', error.message);
    process.exitCode = 1;
  }
}
