import test from 'node:test';
import assert from 'node:assert/strict';
import { isRecordedReplay, makeRecordedReplay, replayRemainingDistances, replaySegment } from '../src/utils/recordedReplay';

test('clips an aircraft day to the selected flight and combines successive UTC days', () => {
  const date = '2026-11-23';
  const replay = makeRecordedReplay([
    { timestamp: 0, trace: [[10, 20, 40], [19, 10, 20, 'ground', 10], [25, 11, 21, 5000, 250]] },
    { timestamp: 25, trace: [[0, 11, 21, 5000, 250], [12, 12, 22, 'ground', 0], [58, 14, 23]] },
  ], date, 19, 37);
  assert.deepEqual(replay?.points, [
    [19, 20, 10, 0, 10],
    [25, 21, 11, 5000, 250],
    [37, 22, 12, 0, 0],
  ]);
  assert.deepEqual(replaySegment(replay!, 0.5), { low: 1, fraction: 0.25 });
  assert.deepEqual(replaySegment(replay!, 1), { low: 1, fraction: 1 });
  assert.equal(replayRemainingDistances(replay!).at(-1), 0);
});

test('a malformed or undersampled track does not start a replay', () => {
  assert.equal(makeRecordedReplay([{ timestamp: 10, trace: [[1, 91, 0], [2, null, 0], [3, 0, 0]] }], '2026-11-23', 10, 20), null);
  assert.equal(isRecordedReplay({ date: '2026-11-23', points: [[10, 0, 0, null, null], [10, 1, 1, null, null]] }), false);
});
