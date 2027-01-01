# Third-party work in Pentaglot

The app's own code is under the Apache License 2.0 (see `LICENSE`). The installer also contains espeak-ng, which is under GPL-3.0, so the installed app as a whole is distributed under the terms of the GPL-3.0.

| What | Where it is used | License |
| --- | --- | --- |
| [espeak-ng](https://github.com/espeak-ng/espeak-ng), through the `espeak-ng` npm package | Pronunciation for the Kokoro and Piper voices, except Chinese | GPL-3.0 |
| [Electron](https://www.electronjs.org), [React](https://react.dev), [Transformers.js](https://github.com/huggingface/transformers.js), [ONNX Runtime](https://onnxruntime.ai), [pinyin-pro](https://github.com/zh-lx/pinyin-pro), [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs), [fflate](https://github.com/101arrowz/fflate), [cross-spawn](https://github.com/moxystudio/node-cross-spawn), [Hanzi Writer](https://github.com/chanind/hanzi-writer), [opencc-js](https://github.com/nk2028/opencc-js) with [OpenCC](https://github.com/BYVoid/OpenCC) data, [Readability](https://github.com/mozilla/readability), [linkedom](https://github.com/WebReflection/linkedom) | The app | MIT, ISC or Apache-2.0 |
| [Whisper](https://github.com/openai/whisper) | Speech recognition, downloaded on first use | Apache-2.0 |
| [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), with sound rules after [misaki](https://github.com/hexgrad/misaki) | Computer voice, downloaded on first use | Apache-2.0 |
| [Supertonic 3](https://huggingface.co/Supertone/supertonic-3) by Supertone | Computer voice, downloaded on first use | OpenRAIL-M, with [use restrictions](https://huggingface.co/Supertone/supertonic-3/blob/main/LICENSE); its text preparation is after their MIT example code |
| [Piper voices](https://huggingface.co/rhasspy/piper-voices) | Computer voice, downloaded on first use | Each voice has its own, in its `MODEL_CARD`. Serbian and Luxembourgish are CC BY-NC-SA 4.0, so not for commercial use |
| [audio-cmn](https://github.com/hugolpz/audio-cmn), read by Yue Tan and Chen Wang | Recordings of Chinese words and syllables, downloaded when needed | CC BY-SA |
| [Wikimedia Commons](https://commons.wikimedia.org) and [Lingua Libre](https://lingualibre.org) | Recordings and photos, downloaded when needed | Shown with each file |
| [Tatoeba](https://tatoeba.org) | Example sentences and recordings, downloaded when needed | CC BY 2.0 FR, or as shown |
| HSK word lists, from [complete-hsk-vocabulary](https://github.com/drkameleon/complete-hsk-vocabulary) | `data/lists/zh.json` | MIT |
| [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict) | Meanings in `data/lists/zh.json`, and the whole dictionary in `data/dict/zh.json.gz` with its pinyin rewritten in tone marks | CC BY-SA 4.0 |
| [Wiktionary](https://en.wiktionary.org) | Definitions, downloaded when a word is looked up | CC BY-SA 4.0 |
| Stroke data from [Make Me a Hanzi](https://github.com/skishore/makemeahanzi), through [hanzi-writer-data](https://github.com/chanind/hanzi-writer-data) | Drawing | Arphic Public License (`data/strokes/ARPHICPL.TXT`) |
| [wordfreq](https://github.com/rspeer/wordfreq) and [simplemma](https://github.com/adbar/simplemma) | Word order and dictionary forms in the other lists | CC BY-SA 4.0, MIT |
| [paraphrase-multilingual-MiniLM-L12-v2](https://huggingface.co/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2) | Made `data/topics.json`; not part of the app | Apache-2.0 |
| [AISHELL-3](https://huggingface.co/datasets/AISHELL/AISHELL-3) and [pinyin-mp3](https://www.npmjs.com/package/@hanzikite/pinyin-mp3) | Recordings used to fit and measure the tone check in `src/shared/tones.ts`; not part of the app | Apache-2.0, Unlicense |
| [Gabarito](https://github.com/naipefoundry/gabarito) and [Atkinson Hyperlegible Next](https://www.brailleinstitute.org/freefont/) | Fonts | SIL OFL 1.1 |
