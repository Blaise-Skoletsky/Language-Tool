<!-- The app's name is in this title, the download section and the title of THIRD-PARTY.md. -->
# Polyglade

A free, open-source Windows app for learning **Chinese** and **French**. Flashcards, lessons, listening, conversation, reading and writing all share one list of the words you know, so everything stays at your level and gets harder as you do.

The lessons, texts and conversations are written for you by AI, through the ChatGPT or Claude plan you already have. There is no account to make, nothing to buy and no API key.

## Download and run it

**[⬇ Download Polyglade for Windows](../../releases/latest/download/Polyglade-Setup.exe)** (free, Windows 10 or 11, no GitHub account needed)

1. Click the download link above. If your browser warns about the file, choose **Keep**.
2. Open **Polyglade-Setup.exe** from your Downloads folder.
3. If a blue box says **Windows protected your PC**, click **More info**, then **Run anyway**. Windows shows this for apps without a paid certificate, and this one has none.
4. Polyglade installs and opens by itself. Pick a language and follow the steps on screen.

Next time, open it from the Start menu, like any other app.

**To update:** do nothing. New versions download by themselves and go in when you close the app. To update right away, click **Restart to update** when it shows up in the menu. If that ever fails, download the file above again and open it. Your progress stays.

![The lesson path](docs/today.png)

[What it does](#what-it-does) · [Good to know](#good-to-know) · [How it uses your AI plan](#how-it-uses-your-ai-plan) · [How it works](#how-it-works) · [Change it or help](#change-it-or-help) · [Credits](#credits)

### Good to know

- **Your AI plan.** On first start the app offers to install [Codex](https://developers.openai.com/codex/cli) or [Claude Code](https://code.claude.com/docs/en/setup) and to open its sign-in. You can skip this and do it later in Settings. The first lessons, flashcards, Anki decks, drawing and the Chinese dictionary work without any AI.
- **One bigger download.** The app fetches its speech tools once, 300 to 650 MB depending on the language. Have about 2 GB free, and a microphone for speaking.
- **If Windows won't let you run it at all,** Smart App Control is probably on. It blocks apps without a certificate and gives no way around it for one app.
- **To remove it,** use **Installed apps** in the Windows settings.
- **Something wrong?** Choose **Report a problem** in Settings, under About, or open an [issue](../../issues).

## What it does

**Words**

- **Five-sided cards.** A word has up to five sides: written form, pinyin, meaning, sound and picture. A card shows one and you give the others, out loud if you like. Each side is scheduled separately, and a word counts as known only when all of them are.
- **Anki decks.** Import `.apkg` files with their sound, pictures and progress, and export any deck back.
- **Decks from a request.** "All HSK 1 words", "sentences from the 1,000 most common words", or anything you can describe.
- **Answers that keep up with you.** The better you know a word, the closer the wrong choices get: today, tomorrow and last week for "yesterday".
- **"I know this word."** Stops the questions about a word, unless you keep missing it.
- **Words you mix up.** The app remembers which words you take for each other, such as 买 and 卖 or *dessus* and *dessous*, and drills them side by side until you can tell them apart.

**Lessons**

- **A path from level 0.** New words, drawing, listening, grammar, reading and talking take turns. You can skip any part.
- **A level test.** Words first, then speaking, understanding and writing. It weighs all your answers, so one slip doesn't set you back.
- **Grammar** that compares each point with the language you already speak.

**Practice**

- **Talk.** Hold a conversation by voice, on a subject you pick, and see your mistakes corrected.
- **Tone coaching for Chinese.** When you say a word, the app draws the melody of your voice over the right tones, says which one was off, and plays the speaker and you back to back. The word still counts.
- **Shadowing.** At the end of a lesson and while listening, repeat a sentence right after the speaker, then hear both voices in a row.
- **Listen and read.** Sentences and texts made from your words plus a few new ones, and real pages from the web. Click any word for its meaning. Read-aloud runs from 0.5x to 2x.
- **Write.** Answer questions in the language and get them back corrected. For Chinese, pinyin without tones is fine.
- **Draw.** Watch the strokes of a Chinese word, trace them, then draw the word from memory. Whole sentences join in as you improve.

**And**

- **The app changes language with you.** Its own buttons and labels switch to the language you're learning once you know the words in them. You can turn any of them back.
- **Simplified or traditional** characters, with the same progress.

<!-- LANGUAGES: this section is the only place that lists them. -->
### Languages

Chinese (Mandarin) and French are what the app is made for. They have built-in first lessons and a fully translated app, and Chinese also has HSK levels, a whole dictionary and stroke order. Other languages in the picker get computer voices and AI lessons, but nobody has checked them closely yet.

## How it uses your AI plan

The app has no AI of its own and no server. It starts the **Codex** or **Claude Code** program on your computer, which you signed in to yourself, sends it a request and reads the answer. It never sees your password or token.

<!-- AI TERMS: to be settled before release. -->
- **Codex** works with a [ChatGPT plan](https://help.openai.com/en/articles/11369540-using-your-chatgpt-plan-in-other-apps-and-sites).
- **Claude Code** works with a Claude plan. Read Anthropic's [terms](https://code.claude.com/docs/en/legal-and-compliance) first: they limit how other apps may use a Claude plan.

You can switch between them in Settings. This project isn't made or endorsed by OpenAI or Anthropic.

**How much it uses.** The app makes the whole unit you are on ahead of time, and the next one when you have three lessons left. That takes about 6 to 9 requests a unit, and everything is saved so nothing is made twice. Conversations, written answers and decks you ask for use more as you go. Extras between units stop at 10 requests a day. You can change that, or turn preparing off, in Settings.

**Which models.** The newest Sol with Codex, or the newest Sonnet with Claude Code. Codex checks your answers with the newest Luna, to keep the wait short. You can name other models in Settings.

**AI makes mistakes.** Explanations, translations and corrections can be wrong, as from any AI. Meanings on the built-in Chinese lists come from a dictionary, and pinyin comes from a pinyin library, not from the AI.

## Your data

Your words and progress are in `%APPDATA%\Language Tool\data` on your computer. (That was the app's first name.) One copy a day is kept in the `backups` folder there, seven in all. Uninstalling leaves the folder in place, so delete it yourself if you want it gone.

Your voice never leaves your computer: speech is turned into text there. What goes out:

| What | To |
| --- | --- |
| The text of your requests, conversations and written answers, with words you are learning | OpenAI or Anthropic, under your own account |
| Words being looked up | Wiktionary, Wikimedia Commons, Tatoeba and GitHub (for Chinese recordings) |
| Downloads of speech tools and updates | Hugging Face and GitHub |

The app sends no statistics. GitHub counts downloads and update checks.

## How it works

It is an [Electron](https://www.electronjs.org) app in TypeScript, with React for the screens and one SQLite file for everything you learn.

```
 screens (src/ui) ──request──▶ engine (src/core) ──▶ words.db, sounds, pictures
      │                             │
      ▼                             ├──▶ codex or claude, started as a program
 speech worker                      └──▶ Wiktionary, Commons, Tatoeba
 (hears and speaks, on your computer)
```

- **One word base.** Every mode reads and updates the same words. [`scheduler.ts`](src/core/scheduler.ts) times each side with FSRS, the method that Anki offers too. A word is only as strong as its weakest side.
- **The engine is one function** from request to response ([`api.ts`](src/core/api.ts)). Electron calls it directly, so the app opens no network port, and the tests call it the same way.
- **AI requests** all go through [`cli.ts`](src/core/ai/cli.ts). Each has a strict shape for the answer ([`schema.ts`](src/core/ai/schema.ts)), and an answer that doesn't fit is refused.
- **Preparing ahead** is in [`stock.ts`](src/core/stock.ts). It makes texts first and then their sounds, in the order you will meet them.
- **Speech** runs in [`speech.worker.ts`](src/ui/speech.worker.ts). Whisper listens. For sound, the app looks for a recording of a real person first. If there is none, a computer voice speaks and Whisper checks what it said. You are told when that check fails. Chinese tones come from a pinyin dictionary and are compared too.
- **Tones** are read from the pitch of your voice ([`pitch.ts`](src/shared/pitch.ts), [`tones.ts`](src/shared/tones.ts)), with no AI. On recordings of native speakers this noticed about 8 in 10 wrong tones in clear single syllables and 4 in 10 in longer words, and called a right tone wrong 2 to 5 times in 100. When it isn't sure, it says so.
- **Drawing** is scored by place, direction and order of the strokes ([`strokes.ts`](src/shared/strokes.ts)). Shaky lines are fine.

**What it can't do:** judge an accent finely. It tells you whether a listener would have understood the right word.

## Change it or help

Ideas, bug reports and pull requests are welcome. You don't need to write code: corrections from people who speak the language are worth the most. Open an [issue](../../issues) for anything.

| To change | Look in |
| --- | --- |
| The built-in first lessons | `data/starters/zh.txt`, `data/starters/fr.txt` |
| The app's own words in Chinese and French | `data/labels.txt` |
| A wrong meaning or reading in the Chinese list | `data/zh-fixes.txt`, then run `scripts/build-data.py` |
| Words missing from the French list, or that don't belong there | The lists at the top of `scripts/build-data.py` |
| Wrong choices that are too alike, or not alike enough | `data/alike.txt` |
| How the AI writes cards | `skills/anki-deck/SKILL.md` |
| What the AI is asked in each mode | `src/core`: `decks.ts`, `grammar.ts`, `listening.ts`, `reading.ts`, `tutor.ts`, `writing.ts` |
| Another AI program | `src/core/ai/cli.ts` |
| The voice of a language, or a new language | `src/shared/voices.ts`, `src/core/languages.ts` |
| The look | `src/ui/style.css` |

To run it from source you need [Node](https://nodejs.org) 22.18 or newer:

```
npm install
npm start            # build and open the app
npm run dev:web      # the same app in a browser, at http://127.0.0.1:4173
npm test             # engine tests
npm run test:app     # opens the desktop app and walks through a first lesson
npm run check:ai codex zh    # sends real requests through your plan
npm run package      # makes the Windows installer in release/
```

For a pull request, run `npm run typecheck` and `npm test` first. GitHub then builds and tests the Windows app. Anything you add is shared under the licence below, so only add data and sounds whose licence allows that, and list them in [THIRD-PARTY.md](THIRD-PARTY.md).

To release, raise `version` in `package.json`, merge, and push a tag with the same number, such as `v1.0.0`.

## Credits

This app stands on the work of many people who shared theirs:

- **Recordings:** [Audio-CMN](https://github.com/hugolpz/audio-cmn/) (CC BY-SA 4.0, 2015), Chen Wang, Yue Tan, Nicolas Vion, Hugo Pierre Lopez, for Chinese. Volunteers on [Wikimedia Commons](https://commons.wikimedia.org), [Lingua Libre](https://lingualibre.org) and [Tatoeba](https://tatoeba.org) for the rest.
- **Photos:** Wikimedia Commons. The app shows the author and licence of each photo and recording when you edit a word.
- **Computer voices:** [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) for Chinese and French, [Supertonic 3](https://huggingface.co/Supertone/supertonic-3) and [Piper](https://huggingface.co/rhasspy/piper-voices) for others, with pronunciation by [espeak-ng](https://github.com/espeak-ng/espeak-ng).
- **Speech recognition:** [Whisper](https://github.com/openai/whisper) by OpenAI.
- **Words:** [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict), [complete-hsk-vocabulary](https://github.com/drkameleon/complete-hsk-vocabulary), [Lexique 3.83](http://www.lexique.org) by Boris New, Christophe Pallier and others for French, [Wiktionary](https://en.wiktionary.org), and [wordfreq](https://github.com/rspeer/wordfreq) by Robyn Speer for the other languages.
- **Sentences:** Tatoeba.
- **Strokes:** [Make Me a Hanzi](https://github.com/skishore/makemeahanzi) and [Hanzi Writer](https://github.com/chanind/hanzi-writer), from fonts by Arphic Technology.
- **Timing of cards:** [FSRS](https://github.com/open-spaced-repetition), by the Open Spaced Repetition group.

[THIRD-PARTY.md](THIRD-PARTY.md) has the full list with every licence.

## Licence

The code is under the [Apache License 2.0](LICENSE). The installed app includes espeak-ng, so as a whole it is under the GPL-3.0. Word lists, recordings and other data keep their own licences.
