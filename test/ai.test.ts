import assert from 'node:assert/strict';
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { failure, readEvents, subscriptionEnv, newest } from '../src/core/ai/cli.ts';
import { isRecordingOf, readCommons, readTatoeba } from '../src/core/media.ts';
import { bestSentence, contains } from '../src/core/decks.ts';
import { setDataRoot } from '../src/core/lists.ts';
import { WordIndex } from '../src/core/text.ts';
import { ownText, readArticle } from '../src/core/page.ts';
import { publicUrl } from '../src/core/reading.ts';
import { getLanguage } from '../src/core/words.ts';
import { app, fakeTool, waitFor } from './helpers.ts';

const word = (term: string, more = {}) => ({ term, reading: '', meaning: `m-${term}`, example: '', exampleReading: '', exampleMeaning: '', notes: '', emoji: '', pictureQuery: '', near: [], ...more });

async function setup(code: string, provider: string, script: string) {
  const a = app();
  const path = fakeTool(a.dir, provider, script);
  await a.call('PUT', '/api/settings', { provider, [`${provider}Path`]: path });
  const lang = await a.call('POST', '/api/languages', { code, nativeCode: 'en' });
  return { ...a, lang };
}

const CLAUDE = (reply: string) => `
require('fs').writeFileSync(__dirname + '/last.json', JSON.stringify({ args, input, env: Object.keys(process.env) }));
const reply = (${reply})(input, args);
console.log(JSON.stringify({ type: 'result', is_error: false, structured_output: reply }));`;

test('a topic deck goes through Claude Code with no tools and no API key', async () => {
  process.env.ANTHROPIC_API_KEY = 'must-not-leak';
  const { call, lang, dir } = await setup('zh', 'claude', CLAUDE(`(input) => input.includes('Turn a request')
    ? { deckName: 'Kitchen', kind: 'words', source: 'topic', levels: [], from: 0, to: 0, count: 2, topic: '' }
    : { words: ${JSON.stringify([word('锅', { reading: 'guó', near: ['bowl', 'knife', 'stove'] }), word('碗', { reading: 'wǎn', example: '我洗碗。', exampleReading: 'Wǒ xǐ wán.' })])} }`));
  await call('POST', `/api/languages/${lang.id}/decks/generate`, { request: 'kitchen words' });
  const [job] = await waitFor(() => call('GET', `/api/languages/${lang.id}/jobs`), (j) => j[0]?.state !== 'running');
  assert.equal(job.state, 'done', job.message);
  const sent = JSON.parse(readFileSync(join(dir, 'last.json'), 'utf8'));
  assert.ok(!sent.env.includes('ANTHROPIC_API_KEY'));
  assert.equal(sent.args[sent.args.indexOf('--tools') + 1], '');
  assert.ok(sent.input.includes('kitchen words'));
  const { words } = await call('GET', `/api/languages/${lang.id}/words`);
  // The AI's wrong tones are replaced with the dictionary's.
  assert.equal(words.find((w: any) => w.term === '锅').reading, 'guō');
  assert.match(words.find((w: any) => w.term === '碗').exampleReading, /xǐ ?wǎn/);
  assert.equal(readdirSync(join(dir, 'ai')).length, 0);
});

test('Codex gets the schema as a file and its reply is read back', async () => {
  const { call, lang } = await setup('fr', 'codex', `
const at = (f) => args[args.indexOf(f) + 1];
JSON.parse(require('fs').readFileSync(at('--output-schema'), 'utf8'));
if (args.at(-1) !== '-' || at('--sandbox') !== 'read-only') process.exit(3);
require('fs').writeFileSync(at('--output-last-message'), JSON.stringify({ surface: 'mange', base: 'manger', reading: '', meaning: 'eats' }));`);
  const g = await call('POST', `/api/languages/${lang.id}/lookup`, { surface: 'mange', sentence: 'Il mange.' });
  assert.equal(g.base, 'manger');
});

test('HSK decks work with no AI at all', async () => {
  const { call, lang } = await setup('zh', 'claude', `console.log(JSON.stringify({ type: 'result', is_error: true, result: 'Not logged in · Please run /login' }))`);
  await call('POST', `/api/languages/${lang.id}/decks/generate`, { preset: { deckName: 'HSK 1', kind: 'words', source: 'level', levels: ['HSK 1'], count: 0 } });
  const [job] = await waitFor(() => call('GET', `/api/languages/${lang.id}/jobs`), (j) => j[0]?.state !== 'running');
  assert.equal(job.state, 'done');
  assert.match(job.message, /294 words added.*not signed in to Claude Code/i);
});

test('conversation credits spoken words, brings back missed ones and shows corrections', async () => {
  const reply = { reply: '你喝水吗？', reading: 'Nǐ hē shuí ma?', translation: 'Do you drink water?', hasMistake: true, corrected: '我喜欢狗。', note: 'Word order.', usedCorrectly: ['狗'], usedWrongly: ['猫'], newWords: [{ surface: '喝', base: '喝', reading: 'hē', meaning: 'to drink' }] };
  const { call, lang, db } = await setup('zh', 'claude', CLAUDE(`() => (${JSON.stringify(reply)})`));
  const { ids } = await call('POST', `/api/languages/${lang.id}/words`, { words: [{ term: '狗', meaning: 'dog' }, { term: '猫', meaning: 'cat' }] });
  const past = Date.now() - 3 * 86_400_000;
  for (const id of ids) {
    db.run('UPDATE words SET started = ?, last_review = ? WHERE id = ?', past, past, id);
    db.run("UPDATE skills SET state = 2, reps = 3, stability = 10, difficulty = 5, due = ?, last_review = ? WHERE word_id = ? AND side = 'meaning'", Date.now() + 9e8, past, id);
  }
  const chat = await call('POST', `/api/languages/${lang.id}/chats`, { topic: 'pets' });
  assert.equal(chat.turns.length, 1);
  assert.match(chat.turns[0].reading, /shuǐ/);
  const after = await call('POST', `/api/chats/${chat.id}`, { message: '我狗喜欢', spoken: true });
  assert.equal(after.turns[1].correction.corrected, '我喜欢狗。');
  assert.equal(after.coins, 2);
  const reps = (term: string) => db.get("SELECT s.reps, s.due FROM skills s JOIN words w ON w.id = s.word_id WHERE w.term = ? AND s.side = 'meaning'", term)!;
  assert.equal(reps('狗').reps, 4);
  assert.ok(reps('猫').due <= Date.now());
});

test('failures are explained in plain words', () => {
  assert.match(failure('claude', 'Not logged in').message, /not signed in to Claude Code/);
  assert.match(failure('codex', 'You have hit your usage limit').message, /usage limit/);
});

test('API keys are kept from the tools but a subscription token is not', () => {
  const env = subscriptionEnv({ OPENAI_API_KEY: 'x', CODEX_API_KEY: 'x', ANTHROPIC_BASE_URL: 'x', CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_OAUTH_TOKEN: 't', PATH: 'p' });
  assert.deepEqual(env, { CLAUDE_CODE_OAUTH_TOKEN: 't', PATH: 'p' });
});

test('real sentences: only licensed recordings, whole words, easiest first', () => {
  const { db } = app();
  db.run("INSERT INTO languages (code, name, native, native_code, created) VALUES ('zh', 'Chinese', 'English', 'en', 0)");
  const lang = getLanguage(db, 1);
  const index = new WordIndex(db, lang);
  const found = readTatoeba({ data: [
    { id: 1, text: '我学习中文。', translations: [[{ text: 'I study Chinese.', is_direct: true }], []], audios: [{ id: 9, author: 'a', license: '' }] },
    { id: 2, text: '他学习量子力学。', translations: [{ text: 'He studies quantum mechanics.', is_direct: true }], audios: [{ id: 8, author: 'b', license: 'CC BY 4.0' }] },
    { id: 3, text: '没有翻译。', translations: [] },
  ] }, 'cmn');
  assert.equal(found.length, 2);
  assert.equal(found[0].audio, null);
  assert.equal(found[1].audio!.license, 'CC BY 4.0');
  assert.equal(bestSentence(found, '学习', lang, index, new Set(['我', '学习', '中文']), new Set())!.text, '我学习中文。');
  assert.equal(contains('他是大学生。', '学生', lang, index), false);
});

test('only public https pages are opened', () => {
  assert.ok(publicUrl('https://fr.wikipedia.org/wiki/Chien'));
  for (const bad of ['http://example.com', 'https://localhost', 'https://192.168.0.1', 'https://a.local', 'file:///etc/passwd', 'https://x.com:8443']) assert.equal(publicUrl(bad), null, bad);
});

test('Codex events give the answer, or the reason there is none', () => {
  const answer = '{"type":"item.completed","item":{"type":"agent_message","text":"{\\"a\\":1}"}}';
  assert.deepEqual(readEvents(`noise\n${answer}\n`), { answer: '{"a":1}', problem: '' });
  const failed = JSON.stringify({ type: 'turn.failed', error: { message: '{"error":{"message":"The model is not available."}}' } });
  assert.equal(readEvents(failed).problem, 'The model is not available.');
});

test('only the parts of a page in the language itself are counted', () => {
  setDataRoot(join(import.meta.dirname, '..'));
  assert.deepEqual(ownText(['Welcome to the story.', '我爱喝茶。', '我爱喝茶。 (Wǒ ài hē chá) I love tea.', '他买了iPhone手机。'], 'zh'), ['我爱喝茶。', '我爱喝茶。', '他买了iPhone手机。']);
  assert.deepEqual(ownText(['This is the story of a cat. Le chat est dans la maison avec sa mère. You can read it with your friends.', 'Bonjour !'], 'fr'), ['Le chat est dans la maison avec sa mère.', 'Bonjour !']);
});

test('a busy reply from Wikimedia Commons is not taken for an empty one', () => {
  assert.throws(() => readCommons({ error: { code: 'cirrussearch-too-busy-error' } }, 'search'));
  assert.deepEqual(readCommons({ batchcomplete: true }, 'search'), []);
});

test('recordings of other Chinese languages are never used for Mandarin', () => {
  const fits = (title: string) => isRecordingOf(title, ['你好', 'nǐhǎo'], 'zh', 'cmn');
  assert.ok(fits('File:Zh-nǐhǎo.ogg') && fits('File:LL-Q9192 (cmn)-雲角-你好.wav'));
  assert.ok(!fits('File:Zh-yue-你好.opus') && !fits('File:LL-Q9186 (yue)-Luilui6666-你好.wav') && !fits('File:Zh-nan-你好.ogg'));
});

test('an article keeps its paragraphs and loses the menus', () => {
  const p = 'Le petit chat habite à la gare depuis longtemps, et tous les voyageurs le connaissent bien. '.repeat(4);
  const { title, paragraphs } = readArticle(`<html><head><title>Le chat - Mon site</title></head><body><nav><a href="/">Accueil</a></nav><article><h1>Le chat</h1><p>${p}</p><p>Il dort<br>le soir.</p><script>x()</script></article><footer>Cookies</footer></body></html>`);
  assert.match(title, /Le chat/);
  assert.ok(paragraphs.includes(p.trim()) && paragraphs.includes('Il dort') && paragraphs.includes('le soir.'));
  assert.ok(!paragraphs.some((x) => /Cookies|Accueil|x\(\)/.test(x)));
});

test('the newest models are used unless one was set by hand', async () => {
  const catalog = JSON.stringify({ models: [{ slug: 'gpt-6.3-astra' }, { slug: 'gpt-6.2-sol', visibility: 'list' }, { slug: 'gpt-6.10-sol' }, { slug: 'gpt-7-sol', visibility: 'hide' }, { slug: 'gpt-6-luna' }] });
  assert.equal(newest(catalog, 'sol'), 'gpt-6.10-sol');
  assert.equal(newest(catalog, 'luna'), 'gpt-6-luna');
  assert.equal(newest('no list', 'sol'), '');
  const { call, lang, dir } = await setup('fr', 'codex', `
if (args[0] === 'debug') { console.log(${JSON.stringify(catalog)}); process.exit(0); }
require('fs').writeFileSync(__dirname + '/args.json', JSON.stringify(args));
require('fs').writeFileSync(args[args.indexOf('--output-last-message') + 1], JSON.stringify({ surface: 'a', base: 'a', reading: '', meaning: 'b' }));`);
  const used = async () => {
    await call('POST', `/api/languages/${lang.id}/lookup`, { surface: 'a', sentence: 'a' });
    const args = JSON.parse(readFileSync(join(dir, 'args.json'), 'utf8'));
    assert.ok(args.includes('model_reasoning_effort=low'));
    return args[args.indexOf('--model') + 1];
  };
  assert.equal(await used(), 'gpt-6.10-sol');
  await call('PUT', '/api/settings', { codexModel: 'gpt-6-luna' });
  assert.equal(await used(), 'gpt-6-luna');
});

test('answers are checked by the fast model without waiting for the tool to close', async () => {
  const catalog = JSON.stringify({ models: [{ slug: 'gpt-6.2-sol' }, { slug: 'gpt-6-luna' }] });
  const { call, lang, dir } = await setup('fr', 'codex', `
const { appendFileSync, existsSync } = require('fs');
if (args[0] === 'debug') { console.log(${JSON.stringify(catalog)}); process.exit(0); }
const model = args[args.indexOf('--model') + 1];
if (!input.includes('Judge one spoken')) process.exit(1);
appendFileSync(__dirname + '/models.txt', model + (args.includes('model_reasoning_effort=low') ? ' low' : '') + ',');
if (model === 'gpt-6-luna' && existsSync(__dirname + '/no-luna')) { console.log(JSON.stringify({ type: 'turn.failed', error: { message: 'The model is not available.' } })); process.exit(1); }
console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '{"correct":true,"note":""}' } }));
setTimeout(() => {}, 4000);`);
  const { ids } = await call('POST', `/api/languages/${lang.id}/words`, { words: [{ term: 'chat', meaning: 'cat' }] });
  const judge = async () => {
    rmSync(join(dir, 'models.txt'), { force: true });
    const from = Date.now();
    assert.equal((await call('POST', `/api/words/${ids[0]}/judge`, { side: 'meaning', heard: 'a kitty' })).correct, true);
    assert.ok(Date.now() - from < 3500);
    return readFileSync(join(dir, 'models.txt'), 'utf8');
  };
  assert.equal(await judge(), 'gpt-6-luna low,');
  writeFileSync(join(dir, 'no-luna'), '');
  assert.equal(await judge(), 'gpt-6-luna low,gpt-6.2-sol low,');
  await call('PUT', '/api/settings', { codexCheckModel: 'gpt-6.2-sol' });
  assert.equal(await judge(), 'gpt-6.2-sol low,');
});

test('Claude checks with its usual model at low effort, from the first result line', async () => {
  const { call, lang, dir } = await setup('fr', 'claude', `
if (!input.includes('Judge one spoken')) process.exit(1);
require('fs').writeFileSync(__dirname + '/args.json', JSON.stringify(args));
console.log(JSON.stringify({ type: 'system', subtype: 'init' }));
console.log(JSON.stringify({ duration_ms: 1, type: 'result', is_error: false, structured_output: { correct: false, note: 'n' } }));
setTimeout(() => {}, 4000);`);
  const { ids } = await call('POST', `/api/languages/${lang.id}/words`, { words: [{ term: 'chat', meaning: 'cat' }] });
  const from = Date.now();
  assert.equal((await call('POST', `/api/words/${ids[0]}/judge`, { side: 'meaning', heard: 'dog' })).correct, false);
  assert.ok(Date.now() - from < 3500);
  const args = JSON.parse(readFileSync(join(dir, 'args.json'), 'utf8'));
  assert.deepEqual([args[args.indexOf('--model') + 1], args[args.indexOf('--effort') + 1]], ['sonnet', 'low']);
});
