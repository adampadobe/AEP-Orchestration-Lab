#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const PROJECT = 'aep-orchestration-lab';
const DEFAULT_BATCH_SIZE = 3;
const MAX_BATCH_SIZE = 5;
const DEFAULT_PAUSE_SECONDS = 70;
const MAX_QUOTA_RETRIES = 2;

export function parseArgs(args) {
  const options = {
    account: '',
    batchSize: DEFAULT_BATCH_SIZE,
    pauseSeconds: DEFAULT_PAUSE_SECONDS,
    functions: [],
    help: false,
  };

  const values = new Map([
    ['--account', 'account'],
    ['--batch-size', 'batchSize'],
    ['--pause-seconds', 'pauseSeconds'],
  ]);
  const functionNames = [];

  for (let i = 0; i < args.length; i += 1) {
    const [flag, inlineValue] = args[i].split('=', 2);
    if (flag === '--help' || flag === '-h') {
      options.help = true;
      continue;
    }

    const key = values.get(flag);
    if (key) {
      const value = inlineValue ?? args[++i];
      if (!value) throw new Error(`${flag} requires a value`);
      if (key === 'account') options.account = value;
      else options[key] = Number(value);
      continue;
    }

    if (flag.startsWith('-')) throw new Error(`Unknown option: ${flag}`);
    functionNames.push(...args[i].split(',').map((name) => name.trim()).filter(Boolean));
  }

  options.functions = [...new Set(functionNames)];
  if (options.help) return options;
  if (!options.account.includes('@')) throw new Error('--account must be the Firebase account email');
  if (!options.functions.length) throw new Error('Provide at least one Firebase function name');
  if (options.functions.some((name) => !/^[A-Za-z][A-Za-z0-9_-]*$/.test(name))) {
    throw new Error('Function names must contain only letters, numbers, underscores, or hyphens');
  }
  if (!Number.isInteger(options.batchSize) || options.batchSize < 1 || options.batchSize > MAX_BATCH_SIZE) {
    throw new Error(`--batch-size must be an integer from 1 to ${MAX_BATCH_SIZE}`);
  }
  if (!Number.isInteger(options.pauseSeconds) || options.pauseSeconds < 60) {
    throw new Error('--pause-seconds must be an integer of at least 60');
  }

  return options;
}

export function makeBatches(functions, batchSize) {
  const batches = [];
  for (let i = 0; i < functions.length; i += batchSize) {
    batches.push(functions.slice(i, i + batchSize));
  }
  return batches;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function deployBatch(functions, account) {
  const selector = functions.map((name) => `functions:${name}`).join(',');
  const args = [
    '--yes',
    '--package=node@22',
    '--package=firebase-tools@latest',
    '--',
    'firebase',
    'deploy',
    '--only',
    selector,
    '--project',
    PROJECT,
    '--account',
    account,
    '--non-interactive',
  ];

  return new Promise((resolve, reject) => {
    const child = spawn('npx', args, { stdio: ['inherit', 'pipe', 'pipe'] });
    let tail = '';
    const keepTail = (chunk) => {
      tail = `${tail}${chunk}`.slice(-32000);
    };

    child.stdout.on('data', (chunk) => {
      process.stdout.write(chunk);
      keepTail(chunk);
    });
    child.stderr.on('data', (chunk) => {
      process.stderr.write(chunk);
      keepTail(chunk);
    });
    child.on('error', reject);
    child.on('close', (code, signal) => {
      resolve({ code: code ?? 1, signal, tail });
    });
  });
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`${error.message}\nUsage: npm run deploy:functions:batched -- --account <email> [--batch-size 3] [--pause-seconds 70] <function-name>...`);
    process.exitCode = 2;
    return;
  }

  if (options.help) {
    console.log('Usage: npm run deploy:functions:batched -- --account <email> [--batch-size 3] [--pause-seconds 70] <function-name>...');
    return;
  }

  const batches = makeBatches(options.functions, options.batchSize);
  for (let i = 0; i < batches.length; i += 1) {
    if (i > 0) {
      console.log(`Waiting ${options.pauseSeconds}s before batch ${i + 1}/${batches.length} to pace Functions writes.`);
      await sleep(options.pauseSeconds * 1000);
    }

    let attempt = 0;
    while (true) {
      console.log(`Deploying batch ${i + 1}/${batches.length}: ${batches[i].join(', ')}`);
      const result = await deployBatch(batches[i], options.account);
      if (result.code === 0) break;

      const quotaLimited = /429|quota exceeded|rate limit/i.test(result.tail);
      if (!quotaLimited || attempt >= MAX_QUOTA_RETRIES) {
        console.error(`Firebase deploy failed${result.signal ? ` (${result.signal})` : ` (exit ${result.code})`}; stopping before the next batch.`);
        process.exitCode = result.code;
        return;
      }

      attempt += 1;
      console.warn(`Quota response received; waiting ${options.pauseSeconds}s before retry ${attempt}/${MAX_QUOTA_RETRIES}.`);
      await sleep(options.pauseSeconds * 1000);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`Firebase function deployment failed: ${error.message}`);
    process.exitCode = 1;
  });
}
