# Pentaglot

A desktop app for learning a language. Flashcards, lessons, listening, conversation and reading all draw on one list of the words you know, so everything stays at your level and gets harder as you do.

![The roadmap](docs/today.png)

## Install on Windows

You need Windows 10 or 11, about 2 GB of free space and a microphone.

1. Download `Pentaglot-Setup` from the [newest release](../../releases/latest) and open it. It needs no administrator rights.
2. Windows may say **Windows protected your PC**, because the installer isn't signed yet. Choose **More info**, then **Run anyway**. If Smart App Control is on, Windows 11 can block the app with no such choice.
3. Pick a language. The app then offers to install [Claude Code](https://code.claude.com/docs/en/setup) or [Codex](https://developers.openai.com/codex/cli) and to open its sign-in. Either one needs your own paid plan. The app never asks for an API key. You can skip this and do it later in Settings.
4. Let it download its speech tools (once, 300 to 650 MB depending on the language).

The first lessons, flashcards, Anki decks, drawing and the Chinese dictionary work without any AI.

New versions download by themselves and go in when you close the app. You can turn that off in Settings, under About.

To remove the app, use **Installed apps** in Windows. Your words stay in `%APPDATA%\Language Tool`, in case you come back. Delete that folder to remove them and the speech tools too.

## If something goes wrong

- **Report a problem** and **Open the problem log** are in Settings, under About. Reports are public, so look through the log first.
- The app copies your words once a day and keeps the last seven copies in `%APPDATA%\Language Tool\data\backups`. If the file with your words is ever damaged, it offers to go back to the newest copy.

## What it does

- **Cards.** Each word has up to five sides: characters, pinyin, meaning, sound and picture. A card shows one at random and you say the rest into the microphone. Each side is scheduled separately, with the same FSRS method Anki uses, and a word counts as known only when all of its sides are.
- **Anki decks.** Import `.apkg` files with their sound, pictures and progress, and export any deck back.
- **Decks from a request.** "All HSK 1 words", "sentences from the 1,000 most common words", or anything you can describe.
- **A path of lessons.** New words, drawing, listening, grammar, reading and talking take turns, from level 0. Most units gather words on a topic such as food or travel. Skip any part you like. A level test, or picking your level, moves you ahead.
- **A fair level test.** Words first, then speaking, understanding and writing. It shows right or wrong after each question and weighs all your answers together, so one slip does not set you back.
- **"I know this word."** Stops the questions about a word. It comes back only if you keep missing it.
- **Grammar.** Short lessons that compare each point with your own language, with exercises.
- **Listen, Talk, Read.** Sentences, conversations and texts written around your words, and real texts from the web that open in the app. Read-aloud runs from 0.5x to 2x, and each text ends with questions.
- **Write.** Once you know about 60 words, the app asks questions and you type the answers. They grow from one sentence to long texts, and each comes back corrected, with a better way to say it. For Chinese, pinyin without tones is fine.
- **Answers that keep up with you.** The better you know a word, the closer the wrong answers get: today, tomorrow and last week for "yesterday", or words that look or sound alike. The mix changes, so it never gives the answer away.
- **Drawing.** Watch the strokes of a Chinese character, trace it, then draw it from memory for a score. Shaky lines are fine: place, direction and order are what count.
- **An app that changes language with you.** An early unit teaches the app's own words. Each button and label switches to the language you're learning once you have answered every word in it well several times, and back if one gets hard again. Later the meanings of words switch too. Point at one to see it in English, right-click to turn it back, or use the switch by the menu to turn everything back.
- **Dictionary.** Look up any word, with examples, sound and links to other dictionaries. In any text, click a word for its meaning and its sound button.
- **Simplified or traditional** characters, for the same words and progress.
- **Several languages,** each with its own progress.

## How it uses your subscription

The app makes the whole unit you are on ready in the background: its words with examples, the grammar lesson, listening sentences, texts with questions, the start of a conversation, writing questions and all their sounds. When you have three lessons left, it makes the next unit too. Everything is saved, so nothing is made twice. Each stop on the lesson path has a mark that says whether it is ready to open. A unit takes about 6 to 9 AI requests, once. Extras between units stop at 10 requests a day. You can change this or turn it off in Settings.

It uses the newest Sonnet with Claude Code and the newest Sol with Codex, unless you name another model in Settings. To keep the wait short, your answers are checked at low effort, and Codex uses the newest Luna for it.

## Pronunciation

The app uses recordings of real people where it can find them. Otherwise a computer voice speaks, the app checks the result by listening to it, and it tells you when that check failed. For Chinese, the voice gets its tones from a pinyin dictionary and the check compares tones too. Speech recognition runs on your computer, and your voice is never sent anywhere.

58 languages have a computer voice. All of them run on your computer, and each is downloaded the first time it is needed:

- Kokoro speaks Chinese, English, French, Hindi, Italian, Portuguese and Spanish.
- Supertonic 3 speaks 26 more, among them Arabic, German, Greek, Japanese, Korean, Polish, Russian, Turkish and Vietnamese. One download of about 400 MB serves them all.
- Piper speaks another 25, among them Bengali, Catalan, Norwegian, Persian, Serbian, Swahili, Tamil and Urdu, with about 65 MB each (Kazakh is 128 MB).

These are the languages you can learn. Others, such as Hebrew and Thai, are left out because there is no good free voice for them. Speech recognition knows some languages poorly, such as Georgian and Luxembourgish, so there the app often says that it could not confirm the voice.

Speech recognition can't judge an accent finely. It tells you whether a listener would have understood the right word.

## Using your own subscription

The app starts the Claude Code or Codex program on your computer, which you signed in to yourself, and never sees your password or token. If you pass this app to other people, they need their own subscription. Anthropic's [terms for developers](https://code.claude.com/docs/en/legal-and-compliance) don't let an app offer Claude sign-in or share one person's plan, so check them before you distribute it widely.

## Where your data is

Everything is in `%APPDATA%\Language Tool\data` on your computer. The folder keeps the first name of the app. Copy that folder, with the app closed, to move to another computer.

Your voice never leaves the computer. What you write, say in a conversation or ask for goes as text to Claude or Codex, under your own account. Words are looked up on Wiktionary, Tatoeba and Wikimedia, speech tools come from Hugging Face, and new versions come from GitHub. The app collects no statistics.

## Development

You need Node 22.12 or newer. The tests need 22.18.

```
npm install
npm start          # build and open the app
npm run dev:web    # the same app in a browser, at http://127.0.0.1:4173
npm test           # engine tests
npm run test:app   # opens the desktop app and walks through a first lesson
npm run check:ai claude zh   # sends real requests through your subscription
npm run check:answers claude zh  # times how fast answers are checked, and how often rightly
npm run check:media          # looks for real recordings and photos online
npm run package    # makes the Windows installer in release/
```

To release a version, raise `version` in `package.json`, merge it, and push a tag with the same number, such as `v0.7.0`. That builds the installer, tests installing, updating and removing it, and adds it to Releases. Installed apps then update to it.

| Folder | What is in it |
| --- | --- |
| `src/core` | The word base, scheduler, decks, lessons and AI calls, as one function from request to response |
| `src/ui` | The screens |
| `src/main` | The Electron window |
| `skills/anki-deck` | The instructions the AI follows to write cards |
| `data` | Word lists, their topics (`scripts/build-topics.mjs`), the hand-made first lessons, and the app's own text in Chinese and French (`labels.txt`) |

Code is under the Apache License 2.0. See [THIRD-PARTY.md](THIRD-PARTY.md) for everything else.
