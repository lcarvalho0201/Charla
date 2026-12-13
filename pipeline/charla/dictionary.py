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


USELESS_GLOSS = re.compile(r'^(alternative (spelling|form) of|obsolete|archaic|misspelling of|abbreviation of|initialism of|plural of|used other than figuratively|see |(the )?name of the .*letter)', re.I)

# When a spelling has several parts of speech, glosses are ordered by this (function words first: "a" is
# "to" before it is the letter's name; "para" is "for" before anything else).
POS_ORDER = ['prep', 'conj', 'pron', 'article', 'det', 'contraction', 'verb', 'adv', 'adj', 'intj', 'particle', 'phrase', 'num', 'noun']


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
    senses: dict[str, dict[str, list[str]]] = {}  # word -> pos -> glosses (clean senses only)
    meta: dict[str, dict] = {}  # word -> {tags, ipa, n, vulgar}
    forms: dict[str, str] = {}
    form_from_verb: set[str] = set()  # forms whose lemma came from a verb entry (preferred: "pasa" -> pasar)
    with open(path, encoding='utf-8') as f:
        for line in f:
            e = json.loads(line)
            word = e.get('word', '')
            low = word.lower()
            multi = ' ' in word
            if not word or (low not in keep_words and not (multi and word.count(' ') <= 3)):
                continue
            pos = e.get('pos', '')
            if pos in {'name', 'proper noun', 'character', 'symbol', 'suffix', 'prefix', 'infix', 'abbrev', 'romanization', 'letter'}:
                continue
            m = meta.setdefault(low, {'tags': set(), 'n': 0, 'vulgar': 0})
            for s in e.get('senses', []):
                st = set(s.get('tags', []))
                for fo in s.get('form_of', []):
                    lemma = fo.get('word', '').lower()
                    if multi or not lemma or lemma == low or low in form_from_verb:
                        continue
                    if low not in forms or pos == 'verb':
                        forms[low] = lemma
                        if pos == 'verb':
                            form_from_verb.add(low)
                if 'form-of' in st or s.get('form_of') or st & SKIP_SENSE:
                    continue
                # nested senses list [heading, specific]: the last gloss is the specific meaning
                gl = [g for g in (_clean_gloss(x) for x in s.get('glosses', [])[-1:]) if g]
                if not gl:
                    continue
                m['n'] += 1
                if st & VULGAR:  # an offensive sense is skipped, not the whole word ("para")
                    m['vulgar'] += 1
                    continue
                m['tags'] |= st
                lst = senses.setdefault(low, {}).setdefault(pos, [])
                for g in gl:
                    if g not in lst:
                        lst.append(g)
            if 'ipa' not in m and (ipa := _ipa(e)):
                m['ipa'] = ipa
    entries: dict[str, dict] = {}
    rank = {p: i for i, p in enumerate(POS_ORDER)}
    for low, m in meta.items():
        by_pos = senses.get(low, {})
        vulgar_only = m['n'] and m['vulgar'] == m['n']
        if not by_pos and not vulgar_only:
            continue
        order = sorted(by_pos, key=lambda p: rank.get(p, len(rank)))
        glosses: list[str] = []
        # first gloss of each part of speech, then the rest, up to 4
        for p in order:
            if by_pos[p][0] not in glosses:
                glosses.append(by_pos[p][0])
        for p in order:
            glosses += [g for g in by_pos[p][1:] if g not in glosses]
        tags = m['tags'] | (VULGAR if vulgar_only else set())
        entries[low] = {
            'g': glosses[:4],
            'pos': order[0] if order else 'noun',
            'tags': sorted(tags & (VULGAR | INFORMAL | {'formal', 'Spain', 'Mexico', 'Latin-America'})),
            **({'ipa': m['ipa']} if 'ipa' in m else {}),
        }
    # A spelling can be both a word of its own and a form of another ("pasa": raisin / form of pasar):
    # forms are kept for both, so tap-to-translate can show the two.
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
