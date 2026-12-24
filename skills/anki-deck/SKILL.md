---
name: anki-deck
description: Write a vocabulary deck from a learner's request, in the word format that Language Tool imports and exports to Anki.
---

# Writing an Anki deck

Turn the learner's request into a list of words worth learning. The app stores each word once, builds one card with up to five sides from it (written form, reading, meaning, sound, picture) and can export the deck to Anki as an .apkg file.

## Choosing words

- Follow the request first: its topic, size and difficulty win over everything below.
- Leave out every word in the learner's list. They have those already.
- Pick words a person would really use for this topic, the most common first.
- Stay close to the learner's level: mostly words they need next, few that are far above it.
- One word or fixed phrase per entry. Do not add full sentences unless the request asks for phrases.
- Do not list two forms of the same word, such as singular and plural.

## Filling the fields

- `term`: the usual dictionary form in the language's normal script. Give nouns their article where the language has gender, such as "der Hund". Use simplified characters for Mandarin unless asked otherwise. Never add notes, romanization or a translation here.
- `reading`: how to pronounce it when the script does not show that. Pinyin with tone marks for Mandarin, jyutping for Cantonese, hiragana for Japanese, a standard romanization for other non-Latin scripts. Leave it empty for languages in Latin script.
- `meaning`: one to three short senses in the learner's own language, separated by "; ". Put the most common sense first. A learner says this aloud, so keep each sense short.
- `example`: one natural sentence that uses the word and otherwise only easy words. Prefer words from the learner's list.
- `exampleReading`: the reading of the whole sentence, by the same rule as `reading`.
- `exampleMeaning`: a translation of the sentence into the learner's own language.
- `notes`: empty, unless there is one thing a learner would get wrong, such as an irregular form, a measure word or a false friend.
- `emoji`: one emoji that shows the word without doubt, such as 🐕 for "dog". Leave it empty for anything abstract or anything the emoji only hints at.
- `pictureQuery`: two to four English words that would find a photo of it, such as "red apple fruit". Fill it only for things, animals, places, foods and actions that a photo shows clearly. Otherwise leave it empty.

## Before answering

Check that each example contains its word, each reading matches its text, and no word appears twice.
