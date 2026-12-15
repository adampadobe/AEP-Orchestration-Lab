import assert from 'node:assert/strict';
import test from 'node:test';

import { makeBatches, parseArgs } from './deploy-functions-batched.mjs';

test('parses an explicit account and function list with defaults', () => {
  assert.deepEqual(parseArgs(['--account', 'developer@example.com', 'one,two', 'three']), {
    account: 'developer@example.com',
    batchSize: 3,
    pauseSeconds: 70,
    functions: ['one', 'two', 'three'],
    help: false,
  });
});

test('deduplicates function names and supports inline options', () => {
  const result = parseArgs([
    '--account=developer@example.com',
    '--batch-size=2',
    '--pause-seconds=90',
    'one,two',
    'two',
  ]);
  assert.deepEqual(result.functions, ['one', 'two']);
  assert.equal(result.batchSize, 2);
  assert.equal(result.pauseSeconds, 90);
});

test('rejects unsafe or invalid deployment options', () => {
  for (const args of [
    ['one'],
    ['--account', 'developer@example.com'],
    ['--account', 'developer@example.com', 'bad/name'],
    ['--account', 'developer@example.com', '--batch-size', '6', 'one'],
    ['--account', 'developer@example.com', '--pause-seconds', '59', 'one'],
  ]) {
    assert.throws(() => parseArgs(args));
  }
});

test('splits function names into bounded sequential batches', () => {
  assert.deepEqual(makeBatches(['one', 'two', 'three', 'four', 'five'], 2), [
    ['one', 'two'],
    ['three', 'four'],
    ['five'],
  ]);
});
