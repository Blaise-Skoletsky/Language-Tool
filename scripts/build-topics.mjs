// Writes data/topics.json: the topic of each word in data/lists, as one letter
// in the order of src/shared/topics.ts. A word gets the topic whose example
// words are closest in meaning, if they are close enough for its language.
//   node scripts/build-topics.mjs [language codes]
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { pipeline } from '@huggingface/transformers';

const MODEL = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
const WORDS = 8000;
const SHARE = 0.45; // Of a language's words that get a topic.
const EXAMPLES = {
  people: 'people, person, friend, man, woman, neighbour, guest, name, meet, greeting, hello, party',
  home: 'home, house, room, family, mother, father, child, bed, door, kitchen, furniture, bathroom',
  food: 'food, eat, drink, restaurant, rice, bread, meat, vegetable, fruit, tea, coffee, cook, breakfast',
  city: 'city, street, road, building, bank, hotel, bridge, square, neighbourhood, bus, subway, turn left',
  travel: 'travel, trip, train, airplane, airport, ticket, passport, ship, abroad, country, suitcase, map',
  nature: 'nature, tree, flower, mountain, river, sea, animal, dog, bird, forest, grass, rain, snow, wind, weather, sun',
  school: 'school, study, learn, teacher, student, book, read, write, exam, class, homework, dictionary, language',
  work: 'work, job, company, office, meeting, manager, employee, salary, business, factory, contract',
  shopping: 'shop, buy, sell, price, cheap, expensive, clothes, shoes, shirt, wear, money, pay, market, colour',
  health: 'health, body, head, hand, doctor, hospital, sick, medicine, pain, tired, sleep, disease, blood',
  time: 'time, day, week, month, year, hour, minute, morning, evening, yesterday, tomorrow, clock, early, late',
  fun: 'music, sing, dance, film, sport, football, game, play, art, painting, photo, concert, theatre, television',
  society: 'government, law, president, election, police, war, army, politics, court, tax, economy, citizen, news',
  science: 'science, technology, computer, internet, machine, energy, research, experiment, number, mathematics, chemistry, space',
  feelings: 'feelings, happy, sad, angry, love, afraid, worry, hope, laugh, cry, proud, surprised, beautiful memory',
};
// These catch words that fit nowhere, so they have to be closer.
const LOOSE = ['feelings', 'fun', 'society', 'science'];

const model = await pipeline('feature-extraction', MODEL, { dtype: 'q8' });
async function embed(texts) {
  const out = [];
  for (let i = 0; i < texts.length; i += 128) out.push(...(await model(texts.slice(i, i + 128), { pooling: 'mean', normalize: true })).tolist());
  return out;
}
const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);

const names = Object.keys(EXAMPLES);
const examples = [];
for (const name of names) examples.push(await embed(EXAMPLES[name].split(', ')));

const file = 'data/topics.json';
const out = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
const codes = process.argv.length > 2 ? process.argv.slice(2) : readdirSync('data/lists').map((f) => f.replace('.json', ''));
for (const code of codes) {
  const rows = JSON.parse(readFileSync(`data/lists/${code}.json`, 'utf8'));
  // Chinese words come with their meaning, which the model places better.
  const texts = code === 'zh' ? rows.map((r) => r[2].replace(/\(.*?\)/g, '').split(';').slice(0, 2).join(',').trim() || '-') : rows.slice(0, WORDS);
  const best = (await embed(texts)).map((v) => {
    const scores = examples.map((e) => {
      const [first, second, third] = e.map((x) => dot(v, x)).sort((a, b) => b - a);
      return first * 0.6 + (second + third) * 0.2;
    });
    const at = scores.indexOf(Math.max(...scores));
    return { name: names[at], score: scores[at] - (LOOSE.includes(names[at]) ? 0.05 : 0) };
  });
  const cut = best.map((b) => b.score).sort((a, b) => b - a)[Math.floor(best.length * SHARE)];
  // Feelings go with people.
  out[code] = best.map((b) => (b.score > cut ? String.fromCharCode(97 + Math.max(0, names.indexOf(b.name === 'feelings' ? 'people' : b.name))) : '.')).join('');
  console.log(code);
}
writeFileSync(file, `{\n${Object.entries(out).sort().map(([code, letters]) => `${JSON.stringify(code)}: ${JSON.stringify(letters)}`).join(',\n')}\n}\n`);
