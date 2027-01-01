# Third-party work in Polyglade

The app's own code is under the Apache License 2.0 (see `LICENSE`). The installer also contains espeak-ng, which is under GPL-3.0, so the installed app as a whole is distributed under the terms of the GPL-3.0 (`LICENSE-GPL-3.0.txt` in the installed app). The source is at https://github.com/Blaise-Skoletsky/Language-Tool.

The data below keeps its own licences. Where one says ShareAlike (SA), a changed copy of that data must be shared under the same licence.

## In the app

| What | Used for | Licence |
| --- | --- | --- |
| [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict), published by MDBG | The Chinese dictionary (`data/dict/zh.json.gz`) and the meanings in `data/lists/zh.json`. Changed: pinyin rewritten in tone marks, meanings shortened in the list | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| [complete-hsk-vocabulary](https://github.com/drkameleon/complete-hsk-vocabulary) by Yanis Zafirópulos | HSK levels in `data/lists/zh.json` | MIT |
| [Lexique 3.83](http://www.lexique.org) by Boris New, Christophe Pallier, Ronald Peereman, Sophie Dufour, Christian Lachaud and others ([how to cite it](#how-to-cite-lexique)) | The French word list, `data/lists/fr.json`. Changed: the 8,000 most used dictionary forms, ordered by use in films and books, without coarse words and with a few modern words moved up | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| [wordfreq](https://github.com/rspeer/wordfreq) by Robyn Speer | Order of the words in the other files in `data/lists`. Changed: the 8,000 most common words, as dictionary forms, without numbers | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), see [its sources](#sources-of-wordfreq) |
| [simplemma](https://github.com/adbar/simplemma) by Adrien Barbaresi | Dictionary forms in those files | MIT, with [data under open licences](https://github.com/adbar/simplemma/tree/main/licenses) |
| [Make Me a Hanzi](https://github.com/skishore/makemeahanzi) by Shaunak Kishore, through [hanzi-writer-data](https://github.com/chanind/hanzi-writer-data) | Strokes (`data/strokes` in the installed app), from the fonts AR PL KaitiM GB and AR PL UKai, © 1999 Arphic Technology Co., Ltd. | Arphic Public License (`data/strokes/ARPHICPL.TXT`) |
| [espeak-ng](https://github.com/espeak-ng/espeak-ng), through the [`espeak-ng`](https://www.npmjs.com/package/espeak-ng) package | Pronunciation for the Kokoro and Piper voices, except Chinese | GPL-3.0 or later |
| [Gabarito](https://github.com/naipefoundry/gabarito) and [Atkinson Hyperlegible Next](https://www.brailleinstitute.org/freefont/) | Fonts | SIL OFL 1.1 |
| [Electron](https://www.electronjs.org), [electron-updater](https://www.electron.build), [React](https://react.dev), [Transformers.js](https://github.com/huggingface/transformers.js), [ONNX Runtime](https://onnxruntime.ai), [pinyin-pro](https://github.com/zh-lx/pinyin-pro), [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs), [fflate](https://github.com/101arrowz/fflate), [cross-spawn](https://github.com/moxystudio/node-cross-spawn), [Hanzi Writer](https://github.com/chanind/hanzi-writer), [opencc-js](https://github.com/nk2028/opencc-js) with [OpenCC](https://github.com/BYVoid/OpenCC) data, [Readability](https://github.com/mozilla/readability), [linkedom](https://github.com/WebReflection/linkedom) | The app | MIT, ISC or Apache-2.0 |
| [misaki](https://github.com/hexgrad/misaki) | Its sound rules for Chinese, followed in `src/shared/mandarin.ts` | Apache-2.0 |
| [Supertonic example code](https://github.com/supertone-inc/supertonic) | Text preparation, followed in `src/shared/voices.ts` | MIT, © 2026 Supertone Inc. |

The full licence texts of the software are in `THIRD-PARTY-LICENSES.txt` in the installed app. `npm run build` writes them to `dist/licenses.txt`.

## Downloaded to your computer when needed

These are not in the installer. They come straight from their own sites.

| What | Used for | Licence |
| --- | --- | --- |
| [Whisper](https://github.com/openai/whisper) by OpenAI, as converted by [onnx-community](https://huggingface.co/onnx-community) | Speech recognition | Apache-2.0 (MIT for the original) |
| [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) and [Kokoro 1.1 zh](https://huggingface.co/hexgrad/Kokoro-82M-v1.1-zh) by hexgrad | Voices for Chinese, English, French, Hindi, Italian, Portuguese and Spanish | Apache-2.0. Trained partly on [SIWIS](https://datashare.ed.ac.uk/handle/10283/2353) (CC BY 4.0) and [Koniwa](https://github.com/koniwa/koniwa) (CC BY 3.0) |
| [Supertonic 3](https://huggingface.co/Supertone/supertonic-3) by Supertone | Voices for 26 more languages, and Bosnian | OpenRAIL-M. Anyone who uses it must keep to its [use restrictions](https://huggingface.co/Supertone/supertonic-3/blob/main/LICENSE) (Attachment A) |
| [Piper voices](https://huggingface.co/rhasspy/piper-voices) | Voices for the languages [listed below](#piper-voices) | One for each voice |
| [Audio-CMN](https://github.com/hugolpz/audio-cmn/) (CC BY-SA 4.0, 2015), Chen Wang, Yue Tan, Nicolas Vion, Hugo Pierre Lopez | Recordings of Chinese words and syllables | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| [Wikimedia Commons](https://commons.wikimedia.org) and [Lingua Libre](https://lingualibre.org) | Recordings and photos | Shown with each one when you edit a word |
| [Tatoeba](https://tatoeba.org) | Example sentences, and recordings whose speaker allows reuse | Sentences [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/). Recordings as shown with each one |
| [Wiktionary](https://en.wiktionary.org) | Definitions | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |

Some recordings on Tatoeba are for non-commercial use only. Keep that in mind if you share a deck that you exported.

### Piper voices

| Language | Source of the voice | Licence of the source |
| --- | --- | --- |
| Afrikaans, Gujarati, Kannada, Marathi, Sinhala, Tamil | Google, through OpenSLR [32](https://openslr.org/32/), [78](https://openslr.org/78/), [79](https://openslr.org/79/), [64](https://openslr.org/64/), [30](https://openslr.org/30/), [65](https://openslr.org/65/) | CC BY-SA 4.0 |
| Albanian | [folsh.ai](https://huggingface.co/edonseki/folsh.ai) | CC0 |
| Armenian | [davit312](https://huggingface.co/davit312/piper-TTS-Armenian) | GPL-2.0 |
| Basque | [Maider](https://huggingface.co/datasets/itzune/maider-dataset) | CC BY 4.0 |
| Bengali | [OpenSLR 37](https://openslr.org/37/) and [CMU Indic](http://festvox.org/cmu_indic/index.html) | CC BY-SA 4.0, and CMU's own |
| Catalan | [FestCat](https://collectivat.cat/asr#upc-festcat-tts-corpora), UPC | CC BY-SA 3.0 ES |
| Georgian | [RHVoice](https://github.com/RHVoice/RHVoice), Natia | See the source |
| Icelandic | [CLARIN-IS dataset](http://hdl.handle.net/20.500.12537/104) | See the source |
| Kazakh, Tatar | ISSAI, [Kazakh](https://github.com/IS2AI/Kazakh_TTS) and [Tatar](https://github.com/IS2AI/TatarTTS) | CC BY 4.0 |
| Luxembourgish | [marylux](https://github.com/marytts/marylux-data) | CC BY-NC-SA 4.0, not for commercial use |
| Malayalam | [Indic TTS](https://www.kaggle.com/code/mpwolke/indic-tts-malayalam-speech-corpus) | See the source |
| Nepali | [OHF Voice](https://github.com/OHF-Voice/voice-datasets) | CC0 |
| Norwegian | [Språkbanken](https://www.nb.no/sprakbanken/en/resource-catalogue/oai-nb-no-sbr-15/) | CC0 |
| Persian | [Datacula](https://tts.datacula.com/) | CC0 |
| Serbian | [Sorbian Institute](https://github.com/marytts/serbski-institut-dsb-data) | CC BY-NC-SA 4.0, not for commercial use |
| Swahili | [Lanfrica](https://lanfrica.com/record/kiswahili-tts-dataset) | See the source |
| Telugu | [AI4Bharat](https://huggingface.co/datasets/ai4bharat/indicvoices_r) | CC BY 4.0 |
| Urdu | Aegis, in the Piper collection | MIT |
| Welsh | [Techiaith, Bangor University](https://huggingface.co/datasets/techiaith/bu-tts-cy-en) | CC BY |

## Used to make the data, not in the app

[paraphrase-multilingual-MiniLM-L12-v2](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2) (Apache-2.0) sorted words into topics for `data/topics.json`. Recordings from [AISHELL-3](https://huggingface.co/datasets/AISHELL/AISHELL-3) (Apache-2.0) and [pinyin-mp3](https://www.npmjs.com/package/@hanzikite/pinyin-mp3) (Unlicense) were used to fit and measure the tone check in `src/shared/tones.ts`. [pypinyin](https://github.com/mozillazg/python-pinyin) (MIT) helped choose readings.

## How to cite Lexique

- New, Boris, Christophe Pallier, Marc Brysbaert and Ludovic Ferrand. 2004. "Lexique 2: A New French Lexical Database." *Behavior Research Methods, Instruments, & Computers* 36 (3): 516–524.
- New, Boris, Marc Brysbaert, Jean Veronis and Christophe Pallier. 2007. "The Use of Film Subtitles to Estimate Word Frequencies." *Applied Psycholinguistics* 28 (4): 661–677. https://doi.org/10.1017/S014271640707035X

## Sources of wordfreq

wordfreq asks that its own sources are named too. It contains data from [Google Books Ngrams](https://books.google.com/ngrams), the [Leeds Internet Corpus](http://corpus.leeds.ac.uk/list.html) of the University of Leeds Centre for Translation Studies, [Wikipedia](https://www.wikipedia.org), [ParaCrawl](https://paracrawl.eu), [OPUS OpenSubtitles 2018](http://opus.nlpl.eu/OpenSubtitles.php) from [OpenSubtitles](http://www.opensubtitles.org/), Twitter, and the SUBTLEX word lists by Marc Brysbaert and others, which are [freely available](http://crr.ugent.be/programs-data/subtitle-frequencies).
