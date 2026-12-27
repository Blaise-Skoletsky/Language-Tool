// Times how long the AI takes to check typed answers, and counts how often it is right.
// Each answer below is known to be right or wrong. Uses an empty data folder that it deletes afterwards.
// Usage: npm run check:answers claude zh [model]
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApp } from '../src/core/api.ts';

const [provider = 'claude', code = 'zh', model = ''] = process.argv.slice(2);
const root = resolve(import.meta.dirname, '..');
const dataDir = mkdtempSync(join(tmpdir(), 'language-tool-answers-'));
const { handle, db } = createApp({ dataDir, root, uiDir: dataDir });

async function call(method: string, path: string, body?: unknown): Promise<any> {
  const res = await handle(new Request(`http://app/api${path}`, { method, body: body ? JSON.stringify(body) : undefined, headers: { 'content-type': 'application/json' } }));
  const out = await res.json();
  if (!res.ok) throw new Error(out.error);
  return out;
}

// Question, answer, and whether the answer has a real mistake.
const WRITTEN: Record<string, [string, string, boolean][]> = {
  zh: [
    ['你喜欢喝什么？', '我很喜欢喝茶，因为茶很好喝。', false],
    ['你喜欢喝什么？', 'wo hen xihuan he cha yi bei', true],
    ['你昨天做了什么？', '我昨天去了商店，买了三个书。', true],
    ['你昨天做了什么？', 'zuotian wo zai jia kan shu', false],
    ['你家有几个人？', '我家有四个人：爸爸、妈妈、姐姐和我。', false],
    ['你怎么去学校？', '我去学校坐公共汽车每天。', true],
  ],
  fr: [
    ["Qu'est-ce que tu aimes boire ?", "J'aime boire du thé, parce que c'est bon.", false],
    ["Qu'est-ce que tu aimes boire ?", "J'aime boire une café le matin.", true],
    ["Qu'est-ce que tu as fait hier ?", "Hier, j'ai allé au magasin.", true],
    ["Qu'est-ce que tu as fait hier ?", "Hier, je suis resté à la maison et j'ai lu un livre.", false],
    ['Décris ta famille.', "J'ai deux sœurs et un frère. Ma mère est professeur.", false],
    ['Comment vas-tu au travail ?', 'Je va au travail en bus tous les jours.', true],
  ],
};

await call('PUT', '/settings', { provider, stockLimit: '0', ...(model && { [`${provider}CheckModel`]: model }) }); // Only the requests below are made.
const lang = await call('POST', '/languages', { code, nativeCode: 'en' });
await call('POST', `/languages/${lang.id}/level`, { band: 1 });
const seconds: number[] = [];
let right = 0;
const cases = WRITTEN[code];
await call('GET', '/ai/status'); // The first start of the day also looks up the newest models.
for (const [question, answer, mistake] of cases) {
  const id = db.run('INSERT INTO writings (lang_id, question, reading, translation, sentences, created) VALUES (?, ?, ?, ?, 1, 0)', lang.id, question, '', '').id;
  const from = Date.now();
  try {
    const { feedback: f } = (await call('POST', `/writing/${id}`, { answer })).writing;
    const s = (Date.now() - from) / 1000;
    const found = f.fixes.length > 0;
    seconds.push(s);
    if (found === mistake) right++;
    console.log(`${found === mistake ? 'ok  ' : 'MISS'} ${s.toFixed(1)} s  ${answer}  ->  ${found ? f.fixes.map((x: any) => `${x.wrong} => ${x.right} (${x.why})`).join('; ') : 'no mistakes'}${f.fits ? '' : ' [does not fit]'}`);
  } catch (e) {
    console.log(`FAIL ${answer}: ${(e as Error).message}`);
  }
}
seconds.sort((a, b) => a - b);
console.log(`\n${provider} ${code} ${model || 'default'}: ${right} of ${cases.length} judged right, middle ${seconds[Math.floor(seconds.length / 2)]?.toFixed(1)} s, slowest ${seconds.at(-1)?.toFixed(1)} s`);
db.close();
rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
process.exit(right === cases.length ? 0 : 1);
