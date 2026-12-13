"""Wiktionary (kaikki.org) extract: glosses, IPA, register tags, and an inflected-form -> lemma map."""
import json
import re
from pathlib import Path

from .paths import WORK

# Senses with these tags are skipped for glosses; entries whose every sense has them are dropped.
SKIP_SENSE = {'archaic', 'obsolete', 'dated', 'rare', 'historical', 'literary', 'poetic'}
VULGAR = {'vulgar', 'offensive', 'derogatory', 'slur', 'ethnic'}
INFORMAL = {'colloquial', 'informal', 'slang'}
LATAM = {'Latin-America', 'Mexico', 'seseo', 'Latin America'}
CONTENT_POS = {'noun', 'verb', 'adj', 'adv', 'intj', 'pron', 'prep', 'conj', 'det', 'num', 'phrase', 'contraction', 'particle'}


def _ipa(entry: dict) -> str | None:
    best = None
    for s in entry.get('sounds', []):
        ipa = s.get('ipa')
        if not ipa or not ipa.startswith('/'):
            continue
        tags = set(s.get('tags', []) + s.get('raw_tags', []))
        if tags & LATAM:
            return ipa
        if best is None and not tags & {'Spain', 'Castilian', 'distinción'}:
            best = ipa
    return best


USELESS_GLOSS = re.compile(r'^(alternative (spelling|form) of|obsolete|archaic|misspelling of|abbreviation of|initialism of|plural of|used other than figuratively|see |the name of the .*letter)', re.I)


def _clean_gloss(g: str) -> str | None:
    g = g.strip().rstrip(';,:')
    if USELESS_GLOSS.match(g):
        return None
    if len(g) > 30:  # drop long parenthetical explanations: "bomb (an explosive device…)" -> "bomb"
        g = re.sub(r'\s*\([^)]*\)', '', g).strip()
    return g if len(g) <= 60 else g[:57].rsplit(' ', 1)[0] + '…'


def load_dictionary(lang: str, path: Path, keep_words: set[str]) -> dict:
    """One streaming pass over the 1.1 GB dump; result cached in work/<lang>/dictionary.json."""
    cache = WORK / lang / 'dictionary.json'
    if cache.exists():
        return json.loads(cache.read_text())
    entries: dict[str, dict] = {}
    forms: dict[str, str] = {}
    with open(path, encoding='utf-8') as f:
        for line in f:
            e = json.loads(line)
            word = e.get('word', '')
            low = word.lower()
            multi = ' ' in word
            if not word or (low not in keep_words and not (multi and word.count(' ') <= 3)):
                continue
            pos = e.get('pos', '')
            if pos in {'name', 'proper noun', 'character', 'symbol', 'suffix', 'prefix', 'infix', 'abbrev', 'romanization'}:
                continue
            glosses, tags = [], set()
            for s in e.get('senses', []):
                st = set(s.get('tags', []))
                for fo in s.get('form_of', []):
                    if not multi and fo.get('word') and low not in forms:
                        forms[low] = fo['word'].lower()
                if 'form-of' in st or s.get('form_of') or st & SKIP_SENSE:
                    continue
                tags |= st
                for g in s.get('glosses', [])[:1]:
                    if g := _clean_gloss(g):
                        glosses.append(g)
            if not glosses:
                continue
            cur = entries.setdefault(low, {'g': [], 'pos': pos, 'tags': []})
            for g in glosses:
                if g not in cur['g'] and len(cur['g']) < 4:
                    cur['g'].append(g)
            cur['tags'] = sorted(set(cur['tags']) | (tags & (VULGAR | INFORMAL | {'formal', 'Spain', 'Mexico', 'Latin-America'})))
            if 'ipa' not in cur and (ipa := _ipa(e)):
                cur['ipa'] = ipa
    for low in entries:
        forms.pop(low, None)  # a word with its own senses is its own lemma
    out = {'entries': entries, 'forms': forms}
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(out, ensure_ascii=False))
    return out


def register_of(tags: list[str]) -> str:
    t = set(tags)
    if t & VULGAR:
        return 'slang'
    if t & {'slang'}:
        return 'slang'
    if t & INFORMAL:
        return 'informal'
    if 'formal' in t:
        return 'formal'
    return 'neutral'
