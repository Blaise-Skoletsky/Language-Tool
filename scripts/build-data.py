"""Builds the word lists in data/. Run it only to refresh them:

    pip install wordfreq simplemma pypinyin emoji
    python scripts/build-data.py path/to/complete.min.json
    python scripts/build-data.py --french path/to/Lexique383.tsv
    node scripts/build-topics.mjs fr

The first file is complete.min.json from github.com/drkameleon/complete-hsk-vocabulary.
The second is the table of Lexique 3.83, from lexique.org. The list of French needs
no packages. Topics follow the order of a list, so build them again after a list changes.
"""
import csv
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "data"
SIZE = 8000

# Single letters that are words. Everything else of one letter is a clipped form such as "l'".
SHORT = {"es": {"y", "a", "o"}, "it": {"e", "a", "o", "è"}, "pt": {"e", "a", "o", "é", "à"}, "en": {"a", "i"}}
# French: words that do not belong in lessons. Coarse words, then clipped forms and bits of other languages.
ODD = set("""merde merdique emmerder emmerdeur putain pute cul foutre foutu con conne connard connasse connerie déconner bordel chier chiant chiotte salope salaud saloperie
enculer enculé baiser niquer bite couille branler branleur pisser nichon garce gouine pédé pd tapette nègre négro bougnoule youpin bâtard enfoiré trou-du-cul sodomiser
l'un l'une d'autres est ben mme faîte jules pissou parce-qu jusqu lorsqu puisqu quoiqu sous-titrage sous-titre etc ii iii ci st dr mm cm km kg ok ya the of and in to it is you for on my be this that at by via vs do go if us as no""".split()) - {"on"}
# Sounds and cries are left out, apart from these.
CRIES = {"merci", "pardon", "allô", "bravo", "hélas", "chut"}
PHRASES = {"est-ce que", "parce que", "tandis que", "afin de", "la plupart"}
# The counts are from before 2007. These words are everyday ones now, or the app needs them itself, so they come at this place at the latest.
NEWER = {"ordinateur": 700, "internet": 750, "site": 900, "portable": 950, "message": 600, "écran": 1100, "mail": 1200, "application": 1300, "réseau": 1300, "euro": 800, "télécharger": 1450, "connexion": 1450,
         "grammaire": 2500, "paramètre": 2500, "prononciation": 3000, "automatiquement": 4500, "exporter": 4800}
RENAME = {"nb": "no", "fil": "tl", "sh": "sr"}

# Readings that a learner meets first, where the dictionary order says otherwise.
READINGS = {
    "得": "de", "地": "de", "着": "zhe", "了": "le", "还": "hái", "都": "dōu", "长": "cháng", "只": "zhǐ", "便": "biàn", "行": "xíng",
    "好": "hǎo", "大": "dà", "没": "méi", "过": "guò", "种": "zhǒng", "少": "shǎo", "看": "kàn", "吧": "ba", "吗": "ma", "呢": "ne",
    "啊": "a", "的": "de", "个": "gè", "和": "hé", "为": "wèi", "要": "yào", "会": "huì", "分": "fēn", "干": "gàn", "教": "jiāo",
    "数": "shǔ", "倒": "dào", "量": "liàng", "发": "fā", "空": "kōng", "重": "zhòng", "乐": "lè", "觉": "jué", "背": "bèi",
    "正": "zhèng", "当": "dāng", "相": "xiāng", "转": "zhuǎn", "处": "chù", "应": "yīng", "号": "hào", "差": "chà", "一": "yī",
    "不": "bù", "谁": "shéi", "那": "nà", "哪": "nǎ", "这": "zhè", "尽": "jǐn", "倒是": "dào shì", "东西": "dōng xi", "地方": "dì fang",
    "上": "shàng", "下": "xià", "里": "lǐ", "中": "zhōng", "家": "jiā", "本": "běn", "口": "kǒu", "点": "diǎn", "块": "kuài",
}
DULL = re.compile(r"^(surname|variant of|old variant|archaic|used in|abbr\. for|also written|see |\(bound form\)$|Japanese variant|erhua variant)", re.I)


def senses(form):
    out = []
    for meaning in form["m"]:
        for part in meaning.split(";"):
            part = re.sub(r"\s+", " ", part).strip()
            if part and not DULL.match(part) and not re.search(r"[\u4e00-\u9fff]", part):
                out.append(part)
    return out


def gloss(parts):
    parts = sorted(parts[:8], key=lambda p: (len(p) > 34, p.startswith("("))) if len(parts) > 1 else parts
    out = []
    for p in parts:
        if len(out) < 3 and p not in out and (not out or len("; ".join(out + [p])) <= 70):
            out.append(p)
    return "; ".join(out)


def emoji_names():
    import emoji

    names = {}
    for char, data in emoji.EMOJI_DATA.items():
        if data.get("status") != emoji.STATUS["fully_qualified"] or len(char.replace("\ufe0f", "")) != 1:
            continue
        name = data["en"].strip(":").replace("_", " ").lower()
        names.setdefault(name, char)
    extra = {
        "money": "💰", "father": "👨", "mother": "👩", "bus stop": "🚏",
        "bread": "🍞", "rice": "🍚", "cooked rice": "🍚", "milk": "🥛", "water": "💧", "tea": "🍵", "coffee": "☕", "egg": "🥚", "fish": "🐟",
        "meat": "🥩", "fruit": "🍎", "vegetable": "🥬", "chicken": "🐔", "dog": "🐕", "cat": "🐈", "bird": "🐦", "horse": "🐎", "cow": "🐄",
        "sheep": "🐑", "pig": "🐖", "tree": "🌳", "flower": "🌸", "sun": "☀️", "moon": "🌙", "star": "⭐", "rain": "🌧️", "snow": "❄️",
        "fire": "🔥", "mountain": "⛰️", "sea": "🌊", "car": "🚗", "bus": "🚌", "train": "🚆", "taxi": "🚕", "bicycle": "🚲", "airplane": "✈️",
        "plane": "✈️", "ship": "🚢", "boat": "⛵", "subway": "🚇", "house": "🏠", "school": "🏫", "hospital": "🏥", "hotel": "🏨",
        "bank": "🏦", "book": "📖", "newspaper": "📰", "pen": "🖊️", "pencil": "✏️", "phone": "📱", "cell phone": "📱", "mobile phone": "📱",
        "computer": "💻", "television": "📺", "television set": "📺", "camera": "📷", "clock": "🕒", "key": "🔑", "door": "🚪", "bed": "🛏️",
        "chair": "🪑", "clothes": "👕", "shoes": "👟", "hat": "👒", "glasses": "👓", "umbrella": "☂️", "money": "💰", "eye": "👁️",
        "ear": "👂", "nose": "👃", "mouth": "👄", "hand": "✋", "foot": "🦶", "leg": "🦵", "tooth": "🦷", "heart": "❤️", "doctor": "🧑‍⚕️",
        "teacher": "🧑‍🏫", "student": "🧑‍🎓", "baby": "👶", "to swim": "🏊", "to run": "🏃", "to sleep": "😴", "to cry": "😢",
        "football": "⚽", "soccer": "⚽", "basketball": "🏀", "gift": "🎁", "birthday": "🎂", "cake": "🍰", "ice cream": "🍨", "noodles": "🍜",
        "beer": "🍺", "wine": "🍷", "sugar": "🍬", "salt": "🧂", "airport": "🛫", "map": "🗺️", "medicine": "💊", "ticket": "🎫",
    }
    names.update(extra)
    # Names that read as a word but whose picture means something else.
    for bad in ("back", "end", "on", "soon", "top", "up", "ok", "cool", "new", "free", "id", "sos", "dash", "anger", "check", "fog", "fast", "play", "memo", "stop", "class", "information", "goods", "coin", "center", "chief", "plus", "wing"):
        names.pop(bad, None)
    return names


def fixes():
    out = {}
    for line in (OUT / "zh-fixes.txt").read_text(encoding="utf-8").splitlines():
        if line and not line.startswith("#"):
            term, meaning, *reading = [part.strip() for part in line.split(" | ")]
            out[term] = (meaning, reading[0] if reading else "")
    return out


def chinese(path):
    from pypinyin import Style, pinyin

    names = emoji_names()
    fixed = fixes()
    rows = []
    for w in json.load(open(path, encoding="utf-8")):
        term = w["s"]
        now = next((int(l[1]) for l in w["l"] if l[0] == "t"), 0)
        old = next((int(l[1]) for l in w["l"] if l[0] == "o"), 0)
        if not now and not old:
            continue
        want = READINGS.get(term) or " ".join(p[0] for p in pinyin(term, style=Style.TONE))
        forms = [(f, senses(f)) for f in w["f"]]
        forms = [f for f in forms if f[1]] or [(f, [m for m in f["m"]][:1]) for f in w["f"]]
        flat = lambda s: s.lower().replace(" ", "")
        lower = [f for f in forms if not f[0]["i"]["y"][:1].isupper()] or forms
        pick = next((f for f in lower if flat(f[0]["i"]["y"]) == flat(want)), None) or lower[0]
        reading = pick[0]["i"]["y"]
        meaning = gloss(pick[1])
        reading = re.sub(r" r$", "r", reading)
        if term in fixed:
            meaning, better = fixed[term]
            reading = better or reading
        first = [re.sub(r"\s*\(.*?\)\s*", "", m).strip().lower() for m in meaning.split("; ")]
        rows.append([term, reading, meaning, now, old, w["q"], next((names[m] for m in first[:2] if m in names), "")])
    rows.sort(key=lambda r: (r[3] or 99, r[5]))
    write("zh", rows)
    print("zh", len(rows))


def write(name, rows):
    text = "[\n" + ",\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in rows) + "\n]\n"
    (OUT / "lists" / f"{name}.json").write_text(text, encoding="utf-8")


def french(path):
    """The dictionary forms of Lexique, by how often they are said in films and written in books."""
    raw = Path(path).read_bytes()
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        text = raw.decode("latin-1")
    number = lambda s: float(s.replace(",", ".") or 0)
    use, kinds = Counter(), defaultdict(Counter)
    for row in csv.DictReader(text.splitlines(), delimiter="\t"):
        row = {re.sub(r"^\d+_", "", k): v for k, v in row.items() if k}
        # A spreadsheet once turned two of the words into capitals. The table has no œ.
        word = re.sub(r"oe(?=[ui])", "œ", row["lemme"].lower())
        said, written = number(row["freqfilms2"]), number(row["freqlivres"])
        use[word] += said * 0.75 + written * 0.25
        kinds[word][row["cgram"]] += said + written
    out = []
    for word, _ in use.most_common():
        kind = kinds[word].most_common(1)[0][0]
        if word in ODD or word.endswith("'") or (len(word) == 1 and word not in "ày") or (" " in word and word not in PHRASES) or (kind == "ONO" and word not in CRIES):
            continue
        out.append(word)
    for word, place in sorted(NEWER.items(), key=lambda p: p[1]):
        if word not in out[:place]:
            if word in out:
                out.remove(word)
            out.insert(place - 1, word)
    write("fr", out[:SIZE])
    print("fr", len(out[:SIZE]))


def frequency():
    import simplemma
    import wordfreq

    for lang in wordfreq.available_languages("best"):
        if lang in ("zh", "fr"):
            continue
        try:
            simplemma.lemmatize("test", lang="hbs" if lang == "sh" else lang)
            code = "hbs" if lang == "sh" else lang
            lemma = lambda w: simplemma.lemmatize(w, lang=code)
            # Drops English words and names that turn up in the raw counts.
            home = lambda w: wordfreq.zipf_frequency(w, lang) > wordfreq.zipf_frequency(w, "en") + 0.5
            real = lambda w: (code == "de" or w == w.lower()) and (lang == "en" or simplemma.is_known(w, lang=code) or home(w))
        except ValueError:
            lemma = lambda w: w
            real = lambda w: True
        seen, out = set(), []
        for word in wordfreq.top_n_list(lang, 40000):
            if not re.fullmatch(r"[^\W\d_]+(?:['’-][^\W\d_]+)*", word) and not re.search(r"[\u0900-\u0dff\u0e00-\u0eff]", word):
                continue
            if len(word) == 1 and re.match(r"[a-zà-ÿа-я]", word) and word not in SHORT.get(lang, ()):
                continue
            base = lemma(word)
            if not real(base):
                continue
            if base in seen or word in seen:
                continue
            seen.update((base, word))
            out.append(base)
            if len(out) == SIZE:
                break
        write(RENAME.get(lang, lang), out)
        print(lang, len(out), end="; ")


if sys.argv[1] == "--french":
    french(sys.argv[2])
else:
    chinese(sys.argv[1])
    if "--chinese-only" not in sys.argv:
        frequency()
