import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { answerQuestion, askQuestions, betterAnswer, writingOpen, writings } from './writing.ts';
import { labelsFor } from './labels.ts';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { Readable } from 'node:stream';
import { importDeck, parseApkg, preview, type ImportOptions, type ParsedDeck } from './anki/import.ts';
import { exportDeck } from './anki/export.ts';
import type { Desktop } from './desktop.ts';
import { currentProvider, openInstaller, openLogin, providerStatus } from './ai/cli.ts';
import { listJobs, makeDeck, stopJob } from './decks.ts';
import { Db, UserError } from './db.ts';
import { buy, pay, SHOP, streak, wallet } from './game.ts';
import { askDictionary, dictionaryLinks, examplesFor, fillWords, searchDictionary, wiktionary, writeExamples } from './dictionary.ts';
import { drawSet, saveDrawings, strokes } from './draw.ts';
import { finishGrammar, listGrammar, openGrammar } from './grammar.ts';
import { finishCheckpoint, finishLesson, markStep, noteLevel, openCheckpoint, openLesson, path } from './lessons.ts';
import { listenSet, markHeard, unheard, writeListening } from './listening.ts';
import { tokenize, WordIndex } from './text.ts';
import { LANGUAGES } from './languages.ts';
import { setDataRoot, listFor, wordList } from './lists.ts';
import { checkMeaning, checkSentence, checkTyped, checkWord } from './match.ts';
import { PIPER, SUPERTONIC, VOICES } from '../shared/voices.ts';
import { attachPicture, ensureAudio, fetchPicture, findRecording, mediaPath, queueMedia, retryMedia, saveMedia, searchPictures, setPicture } from './media.ts';
import { setAlikeRoot } from './options.ts';
import { expectMeaning, expectWord } from './expect.ts';
import { gradeWriting, levelFrom, odds, placementNext } from './placement.ts';
import { deleteLink, findTexts, finishText, getText, listLinks, listTexts, lookUp, openText, pasteText, writeQuestions, writeText } from './reading.ts';
import { budget, noSound, preparing, soundsAhead, topUp, unitsReady } from './stock.ts';
import { aboutOther, finishLookalikes, lookalikes, mixedUp, mixedUpWith, notMixedUp, waitingPairs, wordSaid } from './mixups.ts';
import { nextCard, review, start, stats, syncSkills, undo } from './scheduler.ts';
import { chatReply, chatTurns, judge, listChats, openChat, takeChat } from './tutor.ts';
import type { Side, TestAnswer } from './types.ts';
import * as words from './words.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png',
};

// Cross-origin isolation gives speech recognition more than one processor thread.
const HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; img-src 'self' data:; connect-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'",
};

type Params = { id: number; body: any; query: URLSearchParams; req: Request };
type Route = (p: Params) => unknown;

const SETTINGS = ['provider', 'claudeModel', 'codexModel', 'claudeCheckModel', 'codexCheckModel', 'claudePath', 'codexPath', 'speechModel', 'autoplay', 'quiet', 'theme', 'language', 'stockLimit', 'immersion', 'autoUpdate'];

/**
 * The whole backend as one function from request to response. Electron calls it
 * for the app:// address, so no network port is opened.
 */
export function createApp(opts: { dataDir: string; root: string; uiDir: string; desktop?: Desktop }) {
  setDataRoot(opts.root);
  setAlikeRoot(opts.root);
  const db = new Db(opts.dataDir);
  const uploads = new Map<string, { data: Uint8Array; deck: ParsedDeck }>();
  const models = join(opts.dataDir, 'models');

  const routes: Record<string, Route> = {
    'GET /api/state': () => ({
      languages: words.listLanguages(db),
      catalog: LANGUAGES.map((l) => ({ ...l, voice: !!VOICES[l.code] })),
      settings: Object.fromEntries(SETTINGS.map((k) => [k, db.setting(k)])),
      provider: currentProvider(db),
      budget: budget(db),
    }),
    'PUT /api/settings': ({ body }) => {
      if (body.theme && body.theme !== 'theme:lake' && !wallet(db).owned.includes(body.theme)) throw new UserError('Buy that look in the shop first.');
      for (const k of SETTINGS) if (typeof body[k] === 'string') db.setSetting(k, body[k].slice(0, 500));
      return {};
    },
    'GET /api/ai/status': async () => {
      const [claude, codex] = await Promise.all([providerStatus(db, 'claude'), providerStatus(db, 'codex')]);
      return { claude, codex };
    },
    'POST /api/ai/login': ({ body }) => openLogin(db, body.provider === 'codex' ? 'codex' : 'claude'),

    'POST /api/ai/install': ({ body }) => openInstaller(body.provider === 'codex' ? 'codex' : 'claude'),

    'GET /api/about': () => ({ version: opts.desktop?.version ?? '', update: opts.desktop?.update() ?? { state: 'off', version: '' } }),
    'POST /api/update/check': () => (opts.desktop?.checkForUpdate(), {}),
    'POST /api/update/install': () => (opts.desktop?.installUpdate(), {}),
    'POST /api/update/auto': ({ body }) => (db.setSetting('autoUpdate', body.on ? '1' : '0'), {}),
    'POST /api/folder': ({ body }) => (opts.desktop?.openFolder(body.which === 'logs' ? 'logs' : 'data'), {}),

    'POST /api/languages': ({ body }) => {
      const lang = words.addLanguage(db, String(body.code ?? ''), String(body.nativeCode ?? 'en'));
      db.setSetting('language', String(lang.id));
      return lang;
    },
    'PUT /api/languages/:id': ({ id, body }) => {
      words.getLanguage(db, id);
      if (Number.isFinite(body.newPerDay)) db.run('UPDATE languages SET new_per_day = ? WHERE id = ?', Math.max(0, Math.min(500, Math.round(body.newPerDay))), id);
      if (['simplified', 'traditional'].includes(body.script)) db.run('UPDATE languages SET script = ? WHERE id = ?', body.script, id);
      if (Array.isArray(body.sides)) {
        const sides = words.SIDES.filter((s) => body.sides.includes(s));
        if (!sides.length) throw new UserError('Keep at least one side.');
        db.tx(() => {
          db.run('UPDATE languages SET sides = ? WHERE id = ?', sides.join(','), id);
          for (const w of db.all('SELECT id FROM words WHERE lang_id = ?', id)) syncSkills(db, w.id);
        });
      }
      return words.getLanguage(db, id);
    },
    'DELETE /api/languages/:id': ({ id, body }) => {
      words.requirePhrase('delete', words.getLanguage(db, id), body.confirm);
      db.tx(() => {
        db.run('DELETE FROM languages WHERE id = ?', id);
        for (const key of ['best', 'texts', 'searched']) db.run('DELETE FROM settings WHERE key = ?', `${key}:${id}`);
      });
      return {};
    },
    'POST /api/languages/:id/restart': ({ id, body }) => {
      words.requirePhrase('restart', words.getLanguage(db, id), body.confirm);
      words.restart(db, id);
      return {};
    },
    // Asked for when the app opens and when something was used up. Works in the background.
    'POST /api/languages/:id/prepare': ({ id }) => {
      words.getLanguage(db, id);
      topUp(db, opts.root, id);
      retryMedia(db, id);
      return { preparing: preparing(db) };
    },
    'GET /api/languages/:id/home': ({ id }) => ({
      counts: words.stageCounts(db, id), decks: words.listDecks(db, id), stats: stats(db, id), level: words.currentLevel(db, words.getLanguage(db, id)),
      wallet: wallet(db), streak: streak(db), levelUp: noteLevel(db, id),
      jobs: listJobs(db, id), hasLists: !!wordList(words.getLanguage(db, id).code), labels: labelsFor(db, opts.root, id), writing: writingOpen(db, id), mixups: waitingPairs(db, id),
    }),
    'GET /api/languages/:id/jobs': ({ id }) => listJobs(db, id),
    'DELETE /api/jobs/:id': ({ id }) => (stopJob(db, id), {}),
    'POST /api/languages/:id/level': ({ id, body }) => {
      const lang = words.getLanguage(db, id);
      words.chooseLevel(db, lang, Math.round(Number(body.band)));
      topUp(db, opts.root, id);
      return words.currentLevel(db, lang);
    },
    'POST /api/languages/:id/placement': ({ id, body }) => placementNext(db, opts.root, id, body.answers ?? [], body.without ?? [], !!body.deaf),
    'POST /api/languages/:id/placement/grade': ({ id, body }) => gradeWriting(db, id, String(body.text ?? ''), String(body.meaning ?? ''), String(body.answer ?? '')),
    'POST /api/languages/:id/placement/done': ({ id, body }) => {
      const lang = words.getLanguage(db, id);
      const answers = body.answers as TestAnswer[];
      const band = levelFrom(odds(wordList(lang.code)?.bands.length ?? 0, answers));
      words.chooseLevel(db, lang, band, answers.filter((a) => a.result === 'wrong' && (a.kind === 'word' || a.kind === 'say')));
      topUp(db, opts.root, id);
      return { band, level: words.currentLevel(db, lang) };
    },
    'POST /api/languages/:id/rate': ({ id, body }) => {
      if (!['easy', 'right', 'hard'].includes(body.rating)) throw new UserError('Pick too easy, about right or too hard.');
      const table = body.kind === 'text' ? 'texts' : body.kind === 'turn' ? 'turns' : null;
      if (table) db.run(`UPDATE ${table} SET rating = ? WHERE id = ?`, body.rating, Number(body.item));
      return { offset: words.rateLevel(db, id, body.rating) };
    },

    'GET /api/languages/:id/words': ({ id, query }) => listWords(db, id, query),
    'POST /api/languages/:id/words': ({ id, body }) => {
      const lang = words.getLanguage(db, id);
      const ids: number[] = [];
      let added = 0;
      db.tx(() => {
        const deckId = body.deck ? words.ensureDeck(db, id, String(body.deck)) : undefined;
        const dictionary = new Map((listFor(lang)?.words ?? []).map((w) => [w.term, w]));
        for (const w of (body.words as any[]).slice(0, 20_000)) {
          const term = String(w.term ?? '').trim();
          if (!term) continue;
          const listed = dictionary.get(term);
          // Words from other places in the app may be another form of one already there.
          const twin = body.byKey ? words.findWord(db, lang, term) : null;
          const r = twin ? { id: twin.id, added: false } : words.addWord(db, lang, w.meaning || !listed ? w : { ...listed, ...w, meaning: listed.meaning, reading: listed.reading }, { deckId, rough: !w.meaning });
          if (body.known) words.claim(db, r.id);
          if (r.added) added++;
          ids.push(r.id);
        }
      });
      if (!ids.length) throw new UserError('There are no words to add.');
      if (ids.length <= 200) {
        queueMedia(db, ids);
        if (!body.known) fillWords(db, id, ids);
      }
      return { added, already: ids.length - added, ids };
    },
    'POST /api/words/bulk': ({ body }) => {
      const ids = (body.ids as unknown[]).map(Number).filter(Number.isInteger);
      db.tx(() => {
        for (const id of ids) {
          if (body.action === 'delete') db.run('DELETE FROM words WHERE id = ?', id);
          else if (body.action === 'suspend') db.run('UPDATE words SET suspended = 1 WHERE id = ?', id);
          else if (body.action === 'resume') db.run('UPDATE words SET suspended = 0 WHERE id = ?', id);
          else if (body.action === 'known') words.claim(db, id);
          else if (body.action === 'unsure') words.unclaim(db, id);
          else if (body.action === 'reset') words.assume(db, id, false);
          else throw new UserError('Unknown action.');
        }
      });
      return {};
    },
    'PUT /api/words/:id': ({ id, body }) => words.editWord(db, id, body),
    'POST /api/words/:id/audio': ({ id }) => ensureAudio(db, id),
    'POST /api/words/:id/check': ({ id, body }) => {
      const w = words.getWord(db, id);
      const heard = String(body.heard ?? '');
      const lang = words.getLanguage(db, w.langId);
      // The recording fits the word better than others. Recognition alone mishears about half of all single words.
      if (body.fits && w.kind === 'word') return { verdict: 'correct', heard: body.side === 'meaning' ? w.meaning : w.term, note: '' };
      const meant = body.side === 'meaning';
      const out = body.typed && !meant ? checkTyped(heard, w.term, w.reading, lang.code, w.kind === 'sentence')
        : meant ? (w.kind === 'sentence' ? checkSentence(heard, w.meaning, lang.nativeCode) : checkMeaning(heard, w.meaning))
        : w.kind === 'sentence' ? checkSentence(heard, w.term, lang.code) : checkWord(heard, w.term, w.reading, lang.code);
      if (out.verdict === 'correct' || (!meant && !body.typed)) return out;
      const other = wordSaid(db, w, heard, meant ? 'meaning' : 'word');
      return other && mixedUp(db, id, other.id) ? { ...out, note: aboutOther(lang, other), other: other.id } : out;
    },
    'GET /api/words/:id/expect': ({ id, query }) => {
      const w = words.getWord(db, id);
      const lang = words.getLanguage(db, w.langId);
      if (w.kind !== 'word') return { want: [], others: [] };
      return query.get('side') === 'meaning' ? expectMeaning(db, lang, id, w.meaning) : expectWord(lang, w.term);
    },
    'GET /api/languages/:id/expect': ({ id, query }) => expectWord(words.getLanguage(db, id), query.get('term') ?? ''),
    'POST /api/languages/:id/said': ({ id, body }) => {
      const { code } = words.getLanguage(db, id);
      return body.fits ? { verdict: 'correct', heard: String(body.term), note: '' } : checkWord(String(body.heard ?? ''), String(body.term), String(body.reading ?? ''), code);
    },
    // A wrong pick in a lesson names the other word. `undo` takes back what a check noted.
    'POST /api/words/:id/mixup': ({ id, body }) => (body.undo ? notMixedUp(db, id, Number(body.undo)) : mixedUpWith(db, id, String(body.term ?? '')), {}),
    'GET /api/languages/:id/lookalikes': ({ id, query }) => lookalikes(db, id, Math.max(1, Math.min(5, Number(query.get('limit')) || 3))),
    'POST /api/languages/:id/lookalikes': ({ id, body }) => finishLookalikes(db, id, body.results),
    'POST /api/words/:id/judge': ({ id, body }) => judge(db, id, body.side === 'meaning' ? 'meaning' : 'word', String(body.heard ?? '')),
    'POST /api/words/:id/review': ({ id, body }) => {
      const word = review(db, id, side(body.side), body.rating);
      return { word, coins: body.rating > 1 ? pay(db, word.langId, 'card') : 0 };
    },
    'POST /api/words/:id/start': ({ id, body }) => start(db, id, side(body.side)),
    'GET /api/words/:id/pictures': ({ id, query }) => searchPictures(query.get('q')?.trim() || words.getWord(db, id).meaning.split(/[;,(]/)[0]),
    // Search results are shown through the app, because its page may not load anything from the web.
    'GET /api/thumb': async ({ query }) => {
      const picture = await fetchPicture(query.get('url') ?? '');
      return new Response(picture as BodyInit, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=86400' } });
    },
    'PUT /api/words/:id/picture': ({ id, body }) => (body.thumb ? setPicture(db, id, body) : attachPicture(db, id, null)),
    'POST /api/words/:id/picture': async ({ id, req, query }) => {
      const data = new Uint8Array(await req.arrayBuffer());
      const media = data.length < 10_000_000 && /\.(jpe?g|png|gif|webp)$/i.test(query.get('name') ?? '') ? saveMedia(db, data, query.get('name')!, { kind: 'own' }) : null;
      if (!media) throw new UserError('Choose a JPG, PNG, GIF or WebP picture under 10 MB.');
      return attachPicture(db, id, media);
    },

    'GET /api/languages/:id/next': ({ id, query }) =>
      nextCard(db, id, {
        deckId: Number(query.get('deck')) || undefined,
        quiet: query.get('quiet') === '1',
      }),
    'POST /api/languages/:id/undo': ({ id }) => undo(db, id),

    'POST /api/languages/:id/decks/generate': ({ id, body }) => makeDeck(db, opts.root, id, String(body.request ?? ''), body.preset ?? null),
    'DELETE /api/decks/:id': ({ id, query }) => {
      db.tx(() => {
        if (query.get('words') === '1') {
          db.run('DELETE FROM words WHERE id IN (SELECT word_id FROM deck_words WHERE deck_id = ?) AND id NOT IN (SELECT word_id FROM deck_words WHERE deck_id <> ?)', id, id);
        }
        db.run('DELETE FROM decks WHERE id = ?', id);
      });
      return {};
    },
    'GET /api/decks/:id/export': ({ id }) => {
      const { name, data } = exportDeck(db, id);
      return new Response(data as BodyInit, {
        headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="deck.apkg"; filename*=UTF-8''${encodeURIComponent(name)}` },
      });
    },
    'POST /api/languages/:id/import': async ({ id, req }) => {
      const lang = words.getLanguage(db, id);
      const data = new Uint8Array(await req.arrayBuffer());
      const deck = parseApkg(data);
      if (!deck.notes.length) throw new UserError('This deck has no cards in it.');
      uploads.clear(); // Decks can be large, so only the latest one is held.
      const token = randomUUID();
      uploads.set(token, { data, deck });
      return { token, ...preview(deck, lang.code) };
    },
    'POST /api/languages/:id/import/confirm': ({ id, body }) => {
      const up = uploads.get(String(body.token));
      if (!up) throw new UserError('Choose the deck file again.');
      const result = importDeck(db, words.getLanguage(db, id), up.data, up.deck, { mappings: body.mappings, keepProgress: !!body.keepProgress } satisfies ImportOptions);
      uploads.clear();
      return result;
    },

    'GET /api/languages/:id/path': ({ id }) => path(db, id),
    'POST /api/languages/:id/lesson': ({ id, body }) => openLesson(db, opts.root, id, Number(body.number)),
    'POST /api/languages/:id/lesson/done': ({ id, body }) => {
      const out = finishLesson(db, id, body.words);
      topUp(db, opts.root, id);
      return out;
    },
    'POST /api/languages/:id/step': ({ id, body }) => (markStep(db, id, Number(body.unit), String(body.kind), String(body.state)), topUp(db, opts.root, id), {}),
    'GET /api/languages/:id/grammar': ({ id }) => listGrammar(db, id),
    'POST /api/languages/:id/grammar': ({ id, body }) => {
      const unit = path(db, id, true).units.find((u) => u.number === Number(body.unit));
      if (!unit) throw new UserError('That lesson does not exist.', 404);
      return openGrammar(db, id, unit.number, unit.place, unit.lessons.flatMap((l) => l.words));
    },
    'POST /api/languages/:id/grammar/done': ({ id, body }) => (markStep(db, id, Number(body.unit), 'grammar', 'done'), finishGrammar(db, id, Number(body.unit))),
    'GET /api/languages/:id/draw': ({ id, query }) => drawSet(db, opts.root, id, query.get('text') ?? ''),
    'POST /api/languages/:id/draw': ({ id, body }) => {
      let coins = 0;
      for (let n = saveDrawings(db, id, Array.isArray(body.chars) ? body.chars : []); n > 0; n--) coins += pay(db, id, 'draw');
      return { coins };
    },
    'GET /api/strokes': ({ query }) => new Response(strokes(opts.root, query.get('char') ?? ''), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=31536000' } }),

    'GET /api/languages/:id/dictionary': ({ id, query }) => searchDictionary(db, opts.root, id, query.get('q') ?? ''),
    'GET /api/languages/:id/dictionary/more': async ({ id, query }) => {
      const term = query.get('term') ?? '';
      const lang = words.getLanguage(db, id);
      return { links: dictionaryLinks(lang, term), word: words.findWord(db, lang, term) };
    },
    'GET /api/languages/:id/dictionary/wiktionary': ({ id, query }) => wiktionary(db, id, query.get('term') ?? ''),
    'GET /api/languages/:id/dictionary/examples': ({ id, query }) => examplesFor(db, id, query.get('term') ?? ''),
    'POST /api/languages/:id/dictionary/examples': ({ id, body }) => writeExamples(db, id, String(body.term ?? ''), String(body.meaning ?? '')),
    'POST /api/languages/:id/dictionary/ask': ({ id, body }) => askDictionary(db, id, String(body.q ?? '')),
    'POST /api/languages/:id/checkpoint': ({ id, body }) => openCheckpoint(db, id, Number(body.number)),
    'POST /api/languages/:id/checkpoint/done': ({ id, body }) => finishCheckpoint(db, id, Number(body.number), body.results),
    'GET /api/languages/:id/listen': ({ id }) => listenSet(db, id),
    'POST /api/languages/:id/listen': async ({ id }) => {
      if (unheard(db, id) < 8) await writeListening(db, id);
      return listenSet(db, id);
    },
    'POST /api/languages/:id/heard': ({ id, body }) => (markHeard(db, (body.ids as unknown[]).map(Number)), topUp(db, opts.root, id), {}),
    'GET /api/languages/:id/ahead': ({ id }) => soundsAhead(db, id),
    'POST /api/languages/:id/silent': ({ id, body }) => (noSound(db, words.getLanguage(db, id), (body.texts as unknown[]).map(String)), {}),
    'GET /api/languages/:id/ready': ({ id }) => unitsReady(db, id),
    'POST /api/languages/:id/pay': ({ id, body }) => ({ coins: body.reason === 'listen' ? pay(db, id, 'listen') : 0 }),
    'GET /api/shop': () => ({ items: SHOP, ...wallet(db) }),
    'POST /api/shop': ({ body }) => buy(db, String(body.id)),

    // Splits text into words with their stage, for hover and click anywhere in the app.
    'POST /api/languages/:id/tokens': ({ id, body }) => {
      const lang = words.getLanguage(db, id);
      const index = new WordIndex(db, lang);
      return (body.texts as unknown[]).slice(0, 400).map((t) => tokenize(String(t).slice(0, 5000), lang, index));
    },
    'GET /api/languages/:id/word': ({ id, query }) => {
      const lang = words.getLanguage(db, id);
      const term = query.get('term') ?? '';
      const listed = listFor(lang)?.words.find((w) => w.term === term && w.meaning);
      return { word: words.findWord(db, lang, term), listed: listed ? { surface: term, base: listed.term, reading: listed.reading, meaning: listed.meaning } : null };
    },
    'GET /api/languages/:id/say': async ({ id, query }) => {
      // A learner who pressed the button should not wait for a slow website. The search goes on and its recording is kept for next time.
      const search = findRecording(db, words.getLanguage(db, id), query.get('text') ?? '').catch(() => null);
      const found = await Promise.race([search, new Promise<null>((r) => setTimeout(r, 1500, null))]);
      return found ? { url: found } : {};
    },

    'GET /api/languages/:id/chats': ({ id }) => listChats(db, id),
    'POST /api/languages/:id/chats': ({ id, body }) => {
      words.getLanguage(db, id);
      const topic = String(body.topic ?? '');
      return takeChat(db, id, topic) ?? openChat(db, id, topic);
    },
    'GET /api/chats/:id': ({ id }) => ({ id, turns: chatTurns(db, id) }),
    'POST /api/chats/:id': async ({ id, body }) => {
      const turns = await chatReply(db, id, String(body.message ?? ''), !!body.spoken);
      return { id, turns, coins: pay(db, db.get('SELECT lang_id FROM chats WHERE id = ?', id)!.lang_id, 'talk') };
    },
    'DELETE /api/chats/:id': ({ id }) => (db.run('DELETE FROM chats WHERE id = ?', id), {}),

    'GET /api/languages/:id/writing': ({ id }) => writings(db, id),
    'POST /api/languages/:id/writing': async ({ id }) => {
      if (!writings(db, id).next.length) await askQuestions(db, id);
      return writings(db, id);
    },
    'POST /api/writing/:id': async ({ id, body }) => {
      const writing = await answerQuestion(db, id, String(body.answer ?? ''));
      const langId = db.get('SELECT lang_id FROM writings WHERE id = ?', id)!.lang_id as number;
      topUp(db, opts.root, langId);
      return { writing, coins: writing.feedback!.fits ? pay(db, langId, 'write') : 0 };
    },
    'POST /api/writing/:id/better': ({ id }) => betterAnswer(db, id),
    'DELETE /api/writing/:id': ({ id }) => (db.run('DELETE FROM writings WHERE id = ?', id), {}),

    'GET /api/languages/:id/texts': ({ id }) => ({ texts: listTexts(db, id), links: listLinks(db, id), preparing: preparing(db) }),
    'POST /api/languages/:id/texts': async ({ id, body }) => {
      const text = body.body ? pasteText(db, id, String(body.title ?? ''), String(body.body)) : await writeText(db, id, String(body.topic ?? ''), Number(body.length));
      return openText(db, text);
    },
    'POST /api/languages/:id/find': ({ id, body }) => findTexts(db, id, String(body.topic ?? '')),
    'POST /api/languages/:id/lookup': ({ id, body }) => lookUp(db, id, String(body.surface ?? ''), String(body.sentence ?? '')),
    'GET /api/texts/:id': ({ id }) => openText(db, id),
    'POST /api/texts/:id/questions': ({ id }) => writeQuestions(db, id),
    'POST /api/texts/:id/finish': ({ id, body }) => {
      const before = getText(db, id).finished;
      const langId = db.get('SELECT lang_id FROM texts WHERE id = ?', id)!.lang_id as number;
      const out = finishText(db, id, (body.lookedUp as unknown[]).map(Number).filter(Number.isInteger));
      return { ...out, coins: before ? 0 : pay(db, langId, 'read') };
    },
    'DELETE /api/texts/:id': ({ id }) => (db.run('DELETE FROM texts WHERE id = ?', id), {}),
    'DELETE /api/links/:id': ({ id }) => (deleteLink(db, id), {}),

    // Sentences spoken by the computer voice are kept, so each is made only once.
    'GET /api/clip': ({ query }) => {
      const c = db.get('SELECT file, verified FROM clips WHERE lang = ? AND text = ?', query.get('lang') ?? '', query.get('text') ?? '');
      const path = c && mediaPath(db, c.file);
      if (!path || !existsSync(path)) return new Response(null, { status: 204 });
      return new Response(readFileSync(path) as BodyInit, { headers: { 'Content-Type': 'audio/wav', 'X-Verified': String(c.verified) } });
    },
    'PUT /api/clip': async ({ query, req }) => {
      const data = new Uint8Array(await req.arrayBuffer());
      const [lang, text] = [query.get('lang') ?? '', query.get('text') ?? ''];
      if (!lang || !text || data.length > 20_000_000) throw new UserError('That recording could not be stored.');
      const file = `voice-${createHash('sha1').update(data).digest('hex')}.wav`;
      writeFileSync(mediaPath(db, file), data);
      db.run('INSERT OR REPLACE INTO clips VALUES (?, ?, ?, ?)', lang, text, file, query.get('verified') === '1' ? 1 : 0);
      return {};
    },
    'POST /api/compare': ({ body }) => (body.typed ? checkTyped(String(body.heard ?? ''), String(body.text ?? ''), '', String(body.lang ?? ''), true) : checkSentence(String(body.heard ?? ''), String(body.text ?? ''), String(body.lang ?? ''), !!body.tones)),
    'GET /api/media/:id': ({ id }) => {
      const m = db.get('SELECT * FROM media WHERE id = ?', id);
      const path = m && mediaPath(db, m.file);
      if (!path || !existsSync(path)) throw new UserError('That recording is missing.', 404);
      return new Response(readFileSync(path) as BodyInit, { headers: { 'Content-Type': m.mime, 'Cache-Control': 'max-age=31536000, immutable' } });
    },
  };

  async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    let res: Response;
    try {
      if (url.pathname.startsWith('/api/models/')) res = await model(models, url.pathname.slice('/api/models/'.length));
      else if (url.pathname.startsWith('/api/')) res = await api(req, url);
      else res = file(opts.uiDir, url.pathname);
    } catch (e) {
      if (!(e instanceof UserError)) console.error(e);
      const message = e instanceof UserError ? e.message : 'Something went wrong inside the app. Try again.';
      res = Response.json({ error: message }, { status: e instanceof UserError ? e.status : 500 });
    }
    for (const [k, v] of Object.entries(HEADERS)) res.headers.set(k, v);
    return res;
  }

  async function api(req: Request, url: URL): Promise<Response> {
    let id = 0;
    const at = url.pathname.replace(/\/(\d+)(?=\/|$)/, (_, n) => ((id = Number(n)), '/:id'));
    const route = routes[`${req.method} ${at}`];
    if (!route) throw new UserError('Not found.', 404);
    const json = req.method !== 'GET' && (req.headers.get('content-type') ?? '').includes('json');
    const out = await route({ id, body: json ? JSON.parse((await req.text()) || '{}') : {}, query: url.searchParams, req });
    return out instanceof Response ? out : Response.json(out);
  }

  return { handle, db };
}

function side(value: unknown): Side {
  if (!words.SIDES.includes(value as Side)) throw new UserError('Unknown card side.');
  return value as Side;
}

function listWords(db: Db, langId: number, query: URLSearchParams) {
  const where = ['w.lang_id = ?', 'w.prepared = 0'];
  const args: (string | number)[] = [langId];
  const stage = query.get('stage');
  if (stage) {
    where.push('w.stage = ?');
    args.push(stage);
  }
  const deck = Number(query.get('deck'));
  if (deck) {
    where.push('w.id IN (SELECT word_id FROM deck_words WHERE deck_id = ?)');
    args.push(deck);
  }
  const q = query.get('q')?.trim();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    where.push(`(w.term LIKE ? ESCAPE '\\' OR w.reading LIKE ? ESCAPE '\\' OR w.meaning LIKE ? ESCAPE '\\')`);
    args.push(like, like, like);
  }
  const total = db.get(`SELECT COUNT(*) AS n FROM words w WHERE ${where.join(' AND ')}`, ...args)!.n;
  const rows = db.all(`${words.WORD_SELECT} WHERE ${where.join(' AND ')} ORDER BY w.id DESC LIMIT 100 OFFSET ?`, ...args, Number(query.get('from')) || 0);
  return { total, words: rows.map((r) => words.toWord(db, r)) };
}

function file(dir: string, pathname: string): Response {
  const path = normalize(join(dir, pathname === '/' ? 'index.html' : decodeURIComponent(pathname)));
  if (!path.startsWith(dir + sep) || !existsSync(path) || !statSync(path).isFile()) return new Response('Not found', { status: 404 });
  return new Response(readFileSync(path) as BodyInit, { headers: { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream' } });
}

/** The only files that may be downloaded: speech recognition and the computer voices (see src/shared/voices.ts). */
const MODEL = new RegExp(`^(onnx-community/(whisper-(base|small)|Kokoro-82M-v1\\.0-ONNX|Kokoro-82M-v1\\.1-zh-ONNX)/resolve/main|${PIPER}|${SUPERTONIC})/[\\w./-]+$`);

/**
 * Serves the speech models from disk and downloads each file from
 * Hugging Face the first time, so speech works offline afterwards.
 */
async function model(dir: string, name: string): Promise<Response> {
  if (!MODEL.test(name) || name.includes('..')) return new Response('Not found', { status: 404 });
  const path = join(dir, name.replace(/\/resolve\/\w+/, ''));
  if (existsSync(path)) {
    return new Response(Readable.toWeb(createReadStream(path)) as unknown as BodyInit, { headers: { 'Content-Length': String(statSync(path).size) } });
  }
  let res: Response;
  try {
    res = await fetch(`https://huggingface.co/${name}`);
  } catch {
    throw new UserError('The speech tools need the internet once, to download their model. Check your connection and try again.', 503);
  }
  if (res.status === 404) return new Response('Not found', { status: 404 });
  if (!res.ok || !res.body) throw new UserError('The speech model could not be downloaded. Try again in a minute.', 503);
  mkdirSync(dirname(path), { recursive: true });
  const part = `${path}.${randomUUID()}.part`;
  const out = createWriteStream(part);
  const save = new TransformStream<Uint8Array, Uint8Array>({
    async transform(chunk, ctl) {
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      ctl.enqueue(chunk);
    },
    async flush() {
      await new Promise<void>((r) => out.end(r));
      if (existsSync(path)) rmSync(part, { force: true });
      else renameSync(part, path);
    },
  });
  const size = res.headers.get('content-encoding') ? null : res.headers.get('content-length');
  return new Response(res.body.pipeThrough(save), { headers: size ? { 'Content-Length': size } : {} });
}
