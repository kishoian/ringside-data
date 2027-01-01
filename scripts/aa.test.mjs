import test from 'node:test';
import assert from 'node:assert/strict';
import { extractObjects, extractBoard, extractImageBoard, extractTerminalBench40, validateCategories } from './aa.mjs';

function flight(...chunks) {
  return chunks.map(s => `<script>self.__next_f.push([1,${JSON.stringify(s)}])</script>`).join('');
}

test('Flight decoding preserves escaped names, braces and split objects', () => {
  const row = { name: 'Model "quoted" {test} \\ path', intelligenceIndex: 0, creator: { name: 'Org' } };
  const json = JSON.stringify({ models: [row] });
  const html = flight(json.slice(0, 35), json.slice(35));
  assert.deepEqual(extractObjects(html, 'intelligenceIndex'), [row]);
});

test('selects overall audio pool without mixing other categories or silent ratings', () => {
  const row = { name: 'Wan 3.0', elo: 1174, isCurrent: true };
  const old = { name: 'Retired model', elo: 1300, isCurrent: false };
  const stream = '1:' + JSON.stringify({ withAudioData: '$Q3a', withoutAudioData: '$Q4a' }) + '\n' +
    '3a:' + JSON.stringify([[null, [{ values: row }, { values: old }]], ['other-category', [{ values: { name: 'Wrong pool', elo: 1900 } }]]]) + '\n' +
    '4a:' + JSON.stringify([[null, [{ values: { name: 'Wan 3.0', elo: 1135 } }]]]) + '\n';
  assert.deepEqual(extractBoard(flight(stream), 'withAudioData'), [row]);
  assert.throws(() => extractBoard(flight(stream), 'initialData'), /Missing board/);
});

test('reads Terminal-Bench 4.0 scores only from the matching evaluation', () => {
  const row = { name: 'Model', score: 0.672, creator: { name: 'Org' } };
  const page = JSON.stringify([
    { slug: 'terminalbench-4-1', initialModels: [{ name: 'Wrong', score: 0.99 }] },
    { slug: 'terminalbench-4-0', initialModels: [row, { name: 'Unscored', score: null }, { name: 'Zero', score: 0 }, { name: 'Bad scale', score: 67.2 }] },
    { name: 'Unrelated', score: 0.9 },
  ]);
  assert.deepEqual(extractTerminalBench40(flight(page.slice(0, 100), page.slice(100))), [
    { ...row, terminalBench40: 0.672 },
    { name: 'Zero', score: 0, terminalBench40: 0 },
  ]);
  assert.deepEqual(extractTerminalBench40(flight(JSON.stringify({ name: 'Wrong', score: 0.9 }))), []);
  const legacy = { name: 'Legacy', terminalBench40: 0.5 };
  assert.deepEqual(extractTerminalBench40(flight(JSON.stringify(legacy))), [legacy]);
});

test('rejects missing categories, invalid scores and catastrophic row loss', () => {
  const valid = Object.fromEntries(['chat', 'code', 'image', 'video'].map(cat => [cat, [{ id: 'model', name: 'Model', scores: { [cat]: 0 } }]]));
  assert.doesNotThrow(() => validateCategories(valid));
  assert.throws(() => validateCategories({ ...valid, code: [] }), /code/);
  assert.throws(() => validateCategories({ ...valid, video: [{ id: 'x', name: 'x', scores: { video: NaN } }] }), /video/);
  assert.throws(() => validateCategories(valid, { chat: Array(10).fill({}) }), /loss of models/);
  const old = { code: Array(133).fill({}) };
  assert.throws(() => validateCategories(valid, old), /loss of models in code/);
  assert.doesNotThrow(() => validateCategories(valid, old, { rebaseCode: true }));
  assert.throws(() => validateCategories({ ...valid, code: [] }, old, { rebaseCode: true }), /Missing primary category: code/);
  const oldChat = { chat: Array(265).fill({}) };
  assert.throws(() => validateCategories(valid, oldChat), /loss of models in chat/);
  assert.doesNotThrow(() => validateCategories(valid, oldChat, { rebaseChat: true }));
  assert.throws(() => validateCategories({ ...valid, chat: [] }, oldChat, { rebaseChat: true }), /Missing primary category: chat/);
});


test('joins only overall text-to-image Elo tuples to their model metadata', () => {
  const models = [{ name: 'A', creator: { name: 'Org' }, isCurrent: true },
    { name: 'B', isCurrent: true }, { name: 'Retired', isCurrent: false }];
  const data = { models, scopes: [['reasoning', [[0, 1999]]],
    [null, [[1, 1234.5, 800], [0, 1200], [2, 1400]]]] };
  const props = { capability: 'textToImage', source: { data } };
  const page = JSON.stringify([{ ...props, capability: 'imageEditing' }, props]);
  assert.deepEqual(extractImageBoard(flight(page.slice(0, 120), page.slice(120))),
    [{ ...models[1], elo: 1234.5 }, { ...models[0], elo: 1200 }]);
  const changed = scopes => flight(JSON.stringify({ capability: 'textToImage', source: { data: { models, scopes } } }));
  assert.throws(() => extractImageBoard(changed([['reasoning', [[0, 1999]]]])), /Missing overall/);
  assert.throws(() => extractImageBoard(changed([[null, [[99, 1234]]]])), /Invalid overall/);
  assert.throws(() => extractImageBoard(changed([[null, [[0, null]]]])), /Invalid overall/);
  assert.throws(() => extractImageBoard(changed([[null, [[0, 1000], [0, 1001]]]])), /Invalid overall/);
  const old = '1:' + JSON.stringify({ initialData: '$Qa' }) + '\n' +
    'a:' + JSON.stringify([[null, [{ values: { ...models[0], elo: 1200 } }]]]) + '\n';
  assert.deepEqual(extractImageBoard(flight(old)), [{ ...models[0], elo: 1200 }]);
});
