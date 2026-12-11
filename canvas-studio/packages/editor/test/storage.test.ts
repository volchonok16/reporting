import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Autosaver } from '../src/storage.ts';

test('concurrent flushes wait for the newest queued save', async () => {
  let finishFirst!: () => void;
  let finishSecond!: () => void;
  const first = new Promise<void>((resolve) => { finishFirst = resolve; });
  const second = new Promise<void>((resolve) => { finishSecond = resolve; });
  const states: string[] = [];
  let writes = 0;
  const saver = new Autosaver(() => ++writes === 1 ? first : second);
  saver.onState = (state) => states.push(state);

  const started = saver.flush();
  await Promise.resolve();
  assert.equal(writes, 1);
  const queued = saver.flush();
  assert.equal(queued, started);
  finishFirst();
  await Promise.resolve();
  assert.equal(writes, 2);
  assert.deepEqual(states, ['saving', 'saving']);
  finishSecond();
  await queued;
  assert.deepEqual(states, ['saving', 'saving', 'saved']);
});
