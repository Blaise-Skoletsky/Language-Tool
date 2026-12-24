# Third-party work in Language Tool

The app's own code is under the Apache License 2.0 (see `LICENSE`). The installer also contains espeak-ng, which is under GPL-3.0, so the installed app as a whole is distributed under the terms of the GPL-3.0.

| What | Where it is used | License |
| --- | --- | --- |
| [espeak-ng](https://github.com/espeak-ng/espeak-ng), through the `espeak-ng` npm package | Pronunciation for the computer voice, except Chinese | GPL-3.0 |
| [Electron](https://www.electronjs.org), [React](https://react.dev), [Transformers.js](https://github.com/huggingface/transformers.js), [ONNX Runtime](https://onnxruntime.ai), [pinyin-pro](https://github.com/zh-lx/pinyin-pro), [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs), [fflate](https://github.com/101arrowz/fflate), [cross-spawn](https://github.com/moxystudio/node-cross-spawn) | The app | MIT or Apache-2.0 |
| [Whisper](https://github.com/openai/whisper) | Speech recognition, downloaded on first use | Apache-2.0 |
| [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), with sound rules after [misaki](https://github.com/hexgrad/misaki) | Computer voice, downloaded on first use | Apache-2.0 |
| [audio-cmn](https://github.com/hugolpz/audio-cmn), read by Yue Tan and Chen Wang | Recordings of Chinese words and syllables, downloaded when needed | CC BY-SA |
| [Wikimedia Commons](https://commons.wikimedia.org) and [Lingua Libre](https://lingualibre.org) | Recordings and photos, downloaded when needed | Shown with each file |
| [Tatoeba](https://tatoeba.org) | Example sentences and recordings, downloaded when needed | CC BY 2.0 FR, or as shown |
| HSK word lists, from [complete-hsk-vocabulary](https://github.com/drkameleon/complete-hsk-vocabulary) | `data/lists/zh.json` | MIT |
| [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict) | Meanings in `data/lists/zh.json` | CC BY-SA 4.0 |
| [wordfreq](https://github.com/rspeer/wordfreq) and [simplemma](https://github.com/adbar/simplemma) | Word order and dictionary forms in the other lists | CC BY-SA 4.0, MIT |
| [Gabarito](https://github.com/naipefoundry/gabarito) and [Atkinson Hyperlegible Next](https://www.brailleinstitute.org/freefont/) | Fonts | SIL OFL 1.1 |
