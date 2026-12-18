#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sources = {
  loyalty: 'jet2-loyalty-demo.html',
  decisioning: 'tui-decisioning-demo.html',
  visualiser: 'tui-decisioning-visualiser.html',
};
const templates = Object.fromEntries(Object.entries(sources).map(([key, source]) =>
  [key, fs.readFileSync(path.join(root, 'web/profile-viewer', source), 'utf8')]));
const output = path.join(root, 'functions/demoRecipeTemplates.json');
const content = JSON.stringify({ sources, templates }, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (!fs.existsSync(output) || fs.readFileSync(output, 'utf8') !== content) {
    throw new Error('Recipe shell templates are stale. Run node scripts/build-demo-recipe-templates.mjs.');
  }
} else {
  fs.writeFileSync(output, content);
}
