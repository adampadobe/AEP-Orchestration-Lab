/**
 * Package the existing MCP persona implementation for the isolated Functions
 * deployment root. Run with --check in validation; never maintain a second builder.
 */
import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = path.join(root, 'tools/aep-lab-profile-mcp/src');
const target = path.join(root, 'functions/demoProfilePersona');
const files = [
  ...(await readdir(path.join(source, 'personaBuilder'))).map(name => `personaBuilder/${name}`),
  ...(await readdir(path.join(source, 'placeCatalog'))).map(name => `placeCatalog/${name}`),
  'industries.mjs',
];
let stale = false;
for (const name of files) {
  let content = await readFile(path.join(source, name), 'utf8');
  if (name === 'personaBuilder/common.mjs') {
    content = content.replace(
      "import { LAB_DEFAULT_MOBILE_PHONE } from '../framework/labFramework.mjs';",
      "import prefs from '../../labProfileGenerationPrefsStore.js';\nconst LAB_DEFAULT_MOBILE_PHONE = prefs.DEFAULT_MOBILE_PHONE;",
    );
  }
  const destination = path.join(target, name);
  if (process.argv.includes('--check')) {
    const actual = await readFile(destination, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (actual !== content) { console.error(`Stale persona dependency: ${name}`); stale = true; }
  } else {
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, content);
  }
}
if (stale) process.exitCode = 1;
