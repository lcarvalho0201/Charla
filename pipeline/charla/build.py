"""Assemble a language pack: select items, attach audio, write versioned JSON + audio to public/packs/."""
import hashlib
import json
import shutil
from datetime import datetime, timezone

import regex

from . import tatoeba
from .audio import AudioCache
from .dictionary import VULGAR, load_dictionary, register_of
from .fetch import fetch_all
from .frequency import lemma_ranks, load_word_counts
from .paths import CONTENT, LANGUAGES, PACKS, WORK
from .subtitles import count_patterns, phrase_counts
from .text import short_hash, slug, tokens
from .yamlload import load as load_yaml

LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1']
RANK_LEVEL = [600, 1500, 3000, 6000]  # lemma rank thresholds for A1..B2; beyond = C1
SECOND_PERSON = {'tú', 'te', 'ti', 'contigo', 'tu', 'tus', 'usted', 'ustedes'}


def level_of_rank(rank: int | None) -> int:
    if rank is None:
        return 2
    return next((i for i, t in enumerate(RANK_LEVEL) if rank <= t), 4)


def difficulty(level: int, rank: int | None) -> int:
    within = min(249, (rank or 3000) * 249 // 12000)
    return max(600, min(2200, 700 + level * 250 + within))


class Builder:
    def __init__(self, cfg: dict):
        self.cfg = cfg
        self.lang = cfg['lang']
        self.app = cfg['app']
        self.content = CONTENT / self.lang
        self.items: dict[str, dict] = {}
        self.by_text: dict[str, str] = {}  # normalized text -> item id
        self.spain = [regex.compile(p, regex.IGNORECASE) for p in cfg.get('spain_markers', [])]

    # ---------- helpers ----------
    def yaml(self, name: str):
        p = self.content / name
        return load_yaml(p.read_text()) if p.exists() else None

    def new_id(self, kind: str, text: str) -> str:
        base = f'{kind}:{slug(text)}'
        i, cand = 2, base
        while cand in self.items:
            cand, i = f'{base}-{i}', i + 1
        return cand

    def add(self, item: dict) -> dict:
        key = ' '.join(tokens(item['text']))
        if key in self.by_text and item['kind'] != 'sentence':
            existing = self.items[self.by_text[key]]
            existing['tags'] = sorted(set(existing['tags']) | set(item['tags']))
            return existing
        self.items[item['id']] = item
        self.by_text.setdefault(key, item['id'])
        return item

    def is_spain(self, text: str) -> bool:
        return any(rx.search(text) for rx in self.spain)

    def lemma(self, tok: str) -> str:
        return tok if tok in self.entries else self.forms.get(tok, tok)

    def text_level(self, text: str) -> tuple[int, int | None]:
        toks = tokens(text)
        ranks = [self.ranks.get(self.lemma(t)) for t in toks]
        known = [r for r in ranks if r]
        worst = max(known) if known else None
        lvl = level_of_rank(worst)
        if len(toks) > 9:
            lvl += 1
        if len(toks) > 14:
            lvl += 1
        return min(lvl, 4), worst

    # ---------- stages ----------
    def load_sources(self):
        self.paths = fetch_all(self.lang, self.cfg)
        self.word_counts = load_word_counts(self.paths['frequency'])
        keep = set(sorted(self.word_counts, key=self.word_counts.get, reverse=True)[:50000])
        d = load_dictionary(self.lang, self.paths['dictionary'], keep)
        self.entries, self.forms = d['entries'], d['forms']
        self.ranks, self.form_rank = lemma_ranks(self.word_counts, self.forms, self.entries)
        self.vulgar = {w for w, e in self.entries.items() if set(e['tags']) & VULGAR}
        print(f'dictionary: {len(self.entries):,} entries, {len(self.forms):,} forms; ranked lemmas {len(self.ranks):,}')

    def authored(self):
        """Hand-written conversational glue, false friends and units (marked adapted)."""
        src = {'id': 'charla', 'license': 'CC0-1.0'}
        self.glue = self.yaml('glue.yaml') or []
        for g in self.glue:
            lvl, rank = self.text_level(g['text'])
            self.add({
                'id': self.new_id(g['kind'], g['text']), 'kind': g['kind'], 'text': g['text'], 'translations': g['en'],
                'cefr': g.get('cefr', LEVELS[lvl]), 'difficulty': difficulty(lvl, rank), 'register': g.get('register', 'informal'),
                'tags': [g['kind'], *g.get('tags', [])], 'source': src, 'adapted': True,
                **({'note': g['note']} if g.get('note') else {}),
                **({'literal': g['literal']} if g.get('literal') else {}),
                **({'variant': 'recognize'} if g.get('recognize') else {}),
            })
        self.units = []
        for path in sorted((self.content / 'units').glob('*.yaml')):
            u = load_yaml(path.read_text())
            for c in u.get('chunks', []):
                lvl, rank = self.text_level(c['text'])
                self.add({
                    'id': self.new_id('chunk', c['text']), 'kind': 'chunk', 'text': c['text'], 'translations': c['en'],
                    'cefr': c.get('cefr', LEVELS[min(lvl, LEVELS.index(u['cefr']))]), 'difficulty': difficulty(lvl, rank),
                    'register': c.get('register', 'neutral'), 'tags': [u['id'], *c.get('tags', [])], 'source': src, 'adapted': True,
                    **({'note': c['note']} if c.get('note') else {}),
                    **({'variant': 'recognize'} if c.get('recognize') else {}),
                })
            self.units.append(u)

    def chunks(self):
        """Frequent multi-word expressions from the dictionary, ranked by subtitle frequency."""
        multi = {w for w, e in self.entries.items() if ' ' in w and not set(e['tags']) & VULGAR}
        authored = {' '.join(tokens(i['text'])) for i in self.items.values()}
        counts = phrase_counts(self.lang, self.paths['subtitles'], multi | authored)
        for it in self.items.values():
            if it['kind'] != 'sentence':
                n = counts.get(' '.join(tokens(it['text'])))
                if n:
                    it['tags'] = sorted(set(it['tags']) | {'spoken-frequent'} if n >= 200 else set(it['tags']))
        function_words = set(self.cfg.get('function_words', []))
        ranked = sorted(
            (w for w in multi if counts.get(w, 0) >= 60 and not set(tokens(w)) <= function_words),
            key=lambda w: -counts[w],
        )
        added = 0
        for w in ranked:
            if added >= self.cfg['targets']['chunks']:
                break
            e = self.entries[w]
            lvl, rank = self.text_level(w)
            before = len(self.items)
            self.add({
                'id': self.new_id('chunk', w), 'kind': 'chunk', 'text': w, 'translations': e['g'][:3],
                'cefr': LEVELS[lvl], 'difficulty': difficulty(lvl, rank), 'register': register_of(e['tags']),
                'tags': ['mined'], 'source': {'id': 'wiktionary', 'ref': w, 'license': 'CC BY-SA 4.0'},
                **({'ipa': e['ipa']} if e.get('ipa') else {}),
                **({'variant': 'recognize'} if 'Spain' in e['tags'] else {}),
            })
            added += len(self.items) > before
        print(f'chunks: {added} mined + {sum(1 for i in self.items.values() if i.get("adapted"))} authored')

    def sentences(self):
        policy = self.cfg['audio_speakers']
        sents = tatoeba.load(self.paths, policy)
        chunk_keys = {tuple(tokens(i['text'])) for i in self.items.values() if i['kind'] in ('chunk', 'filler')}
        chunk_lens = {len(c) for c in chunk_keys if c}
        scored = []
        for s in sents.values():
            toks = tokens(s.text)
            if not 2 <= len(toks) <= 14 or regex.search(r'\d', s.text) or set(toks) & self.vulgar:
                continue
            spain = self.is_spain(s.text)
            # prefer the target-accent recording; Spain-only wording goes with the Spain speaker
            audio = sorted(s.audio, key=lambda a: (policy[a[1]]['accent'] == 'es-ES') != spain)
            score = 0.0
            if any(policy[a[1]]['accent'] == self.lang for a in audio):
                score += 5
            if '?' in s.text or '¡' in s.text:
                score += 1
            if set(toks) & SECOND_PERSON:
                score += 1
            if any(tuple(toks[i : i + n]) in chunk_keys for n in chunk_lens for i in range(len(toks) - n + 1)):
                score += 1.5
            if regex.search(r'(?<!^)(?<![.¿¡!?]\s)\b\p{Lu}\p{Ll}+', s.text):  # names mid-sentence (Tom, María…)
                score -= 1.5
            if spain and not any(policy[a[1]]['accent'] == 'es-ES' for a in audio):
                score -= 3  # Spain-only wording without a Spain voice: avoid
            scored.append((score, s, toks, spain, audio))
        scored.sort(key=lambda x: -x[0])

        target = self.cfg['targets']['sentences']
        spain_cap = self.cfg['targets'].get('spain_sentences', 300)
        chosen, spain_n, examples = [], 0, {}
        top_lemmas = set(sorted(self.ranks, key=self.ranks.get)[: self.cfg['targets']['words']])
        covered: set[str] = set()

        def accent(audio):
            return policy[audio[0][1]]['accent'] if audio else None

        def take(row):
            sc, s, toks, spain, audio = row
            examples[s.id] = True
            covered.update({self.lemma(t) for t in toks} & top_lemmas)
            chosen.append((s, toks, spain, audio))

        # 1. Spain-accent native clips, up to their own quota (for "recognize Spain Spanish")
        for row in scored:
            if spain_n >= spain_cap:
                break
            if accent(row[4]) == 'es-ES':
                take(row)
                spain_n += 1
        # 2. every usable sentence with a native recording in the target accent
        for row in scored:
            if len(chosen) >= target:
                break
            if row[1].id not in examples and accent(row[4]) == self.lang and row[0] >= 0:
                take(row)
        # 3. synthetic-voice sentences only to cover frequent words still without an example
        for row in scored:
            if len(chosen) >= target:
                break
            sc, s, toks, spain, audio = row
            if s.id in examples or spain or sc < 1:
                continue
            if {self.lemma(t) for t in toks} & (top_lemmas - covered):
                take(row)
        # 4. fill any remaining slots with the best of the rest
        for row in scored:
            if len(chosen) >= target:
                break
            if row[1].id not in examples and not row[3]:
                take(row)
        self.sentence_pool = []
        for s, toks, spain, audio in chosen:
            lvl, rank = self.text_level(s.text)
            item = self.add({
                'id': f'sentence:t{s.id}', 'kind': 'sentence', 'text': s.text, 'translations': s.translations,
                'cefr': LEVELS[lvl], 'difficulty': difficulty(lvl, rank), 'register': 'neutral',
                'tags': ['accent-es-ES'] if audio and policy[audio[0][1]]['accent'] == 'es-ES' else [],
                'source': {'id': 'tatoeba', 'ref': s.id, 'license': 'CC BY 2.0 FR', 'author': s.owner},
                **({'variant': 'recognize'} if spain else {}),
            })
            item['_audio'] = audio[:1]
            # The static server is fast but keyed by sentence: only safe when the sentence has one recording.
            item['_audio_url'] = (
                f'https://audio.tatoeba.org/sentences/{self.cfg["tatoeba"]}/{s.id}.mp3'
                if s.recordings == 1 else f'https://tatoeba.org/en/audio/download/{audio[0][0]}'
            ) if audio else None
            item['_lemmas'] = {self.lemma(t) for t in toks}
            self.sentence_pool.append(item)
        native_n = sum(1 for c in chosen if c[3])
        print(f'sentences: {len(chosen)} chosen ({native_n} native: {spain_n} Spain accent) from {len(scored):,} candidates')

    def words(self):
        pool = self.sentence_pool
        index: dict[str, list[str]] = {}
        for it in pool:
            for l in it['_lemmas']:
                index.setdefault(l, []).append(it['id'])
        ff = {f['word']: f for f in (self.yaml('falsefriends.yaml') or [])}
        n = 0
        for lemma in sorted(self.ranks, key=self.ranks.get):
            if n >= self.cfg['targets']['words']:
                break
            e = self.entries[lemma]
            if ' ' in lemma or len(lemma) < 2 or set(e['tags']) & VULGAR:
                continue
            rank = self.ranks[lemma]
            lvl = level_of_rank(rank)
            item = {
                'id': self.new_id('word', lemma), 'kind': 'word', 'text': lemma, 'translations': e['g'][:3],
                'lemma': lemma, 'pos': e['pos'], 'freqRank': rank, 'cefr': LEVELS[lvl], 'difficulty': difficulty(lvl, rank),
                'register': register_of(e['tags']), 'tags': [], 'source': {'id': 'wiktionary', 'ref': lemma, 'license': 'CC BY-SA 4.0'},
                **({'ipa': e['ipa']} if e.get('ipa') else {}),
                **({'variant': 'recognize'} if 'Spain' in e['tags'] else {}),
            }
            if lemma in ff:
                f = ff.pop(lemma)
                item['falseFriendOf'] = [{'lang': f['lang'], 'word': f['looks_like'], 'actually': f['actually']}]
                item['tags'].append('false-friend')
            if lemma in index:
                item['examples'] = sorted(index[lemma], key=lambda i: len(self.items[i]['text']))[:2]
            self.add(item)
            n += 1
        for f in ff.values():  # false friends outside the top list are still worth learning
            e = self.entries.get(f['word'])
            if not e:
                continue
            rank = self.ranks.get(f['word'])
            lvl = level_of_rank(rank)
            self.add({
                'id': self.new_id('word', f['word']), 'kind': 'word', 'text': f['word'], 'translations': e['g'][:3],
                'lemma': f['word'], 'pos': e['pos'], 'cefr': LEVELS[lvl], 'difficulty': difficulty(lvl, rank), 'register': register_of(e['tags']),
                'tags': ['false-friend'], 'falseFriendOf': [{'lang': f['lang'], 'word': f['looks_like'], 'actually': f['actually']}],
                'source': {'id': 'wiktionary', 'ref': f['word'], 'license': 'CC BY-SA 4.0'},
                **({'freqRank': rank} if rank else {}), **({'ipa': e['ipa']} if e.get('ipa') else {}),
            })
        print(f'words: {n} by spoken frequency (+ extra false friends)')

    def reductions(self):
        reds = self.yaml('reductions.yaml') or []
        counts = count_patterns(self.paths['subtitles'], {r['text']: r['pattern'] for r in reds})
        for r in reds:
            self.add({
                'id': self.new_id('reduction', r['full'] + '-' + r['text']), 'kind': 'reduction', 'text': r['text'],
                'translations': r['en'], 'literal': r['full'], 'cefr': r.get('cefr', 'B1'), 'difficulty': 1250,
                'register': 'informal', 'tags': ['reduction', 'listening'] + (['spoken-frequent'] if counts.get(r['text'], 0) >= 200 else []),
                'note': r.get('note', f'Casual speech for "{r["full"]}".'), 'source': {'id': 'charla', 'license': 'CC0-1.0'}, 'adapted': True,
            })
        print(f'reductions: {len(reds)} (subtitle hits: {sum(counts.values()):,})')

    def assemble_units(self):
        src = {'id': 'charla', 'license': 'CC0-1.0'}
        self.unit_out, self.dialogues, self.texts = [], [], []
        for u in self.units:
            kw = {self.lemma(k) for k in u.get('keywords', [])}
            own = [i['id'] for i in self.items.values() if u['id'] in i['tags']]
            sents = [s for s in self.sentence_pool if s['_lemmas'] & kw]
            sents.sort(key=lambda s: (abs(LEVELS.index(s['cefr']) - LEVELS.index(u['cefr'])), s['difficulty']))
            for s in sents[: u.get('sentences', 15)]:
                s['tags'] = sorted(set(s['tags']) | {u['id']})
            words = [i['id'] for i in self.items.values() if i['kind'] == 'word' and i['lemma'] in kw]
            glue = [i['id'] for i in self.items.values() if i['kind'] in ('filler', 'reduction') and u['id'] in i['tags']]
            d = u['dialogue']
            dialogue = {
                'id': f'd-{u["id"]}', 'title': d['title'], 'setting': d['setting'], 'roles': d['roles'], 'start': d['start'],
                'nodes': {
                    k: {
                        'npc': {'text': n['npc']['text'], 'translation': n['npc']['en']},
                        'responses': [
                            {'intent': r['intent'], 'accepted': r['accepted'], 'next': r.get('next'), **({'keywords': r['keywords']} if r.get('keywords') else {})}
                            for r in n['responses']
                        ],
                        **({'fallback': {'text': n['fallback']['text'], 'translation': n['fallback']['en']}} if n.get('fallback') else {}),
                    }
                    for k, n in d['nodes'].items()
                },
                'source': src,
            }
            self.dialogues.append(dialogue)
            text_ids = []
            for t in u.get('texts', []):
                text_ids.append(t['id'])
                self.texts.append({
                    'id': t['id'], 'type': t['type'], 'title': t['title'], 'cefr': t.get('cefr', u['cefr']), 'body': t['body'].strip(),
                    'questions': t.get('questions', []), 'adapted': True, 'source': src,
                })
            self.unit_out.append({
                'id': u['id'], 'title': u['title'], 'situation': u['situation'], 'functions': u['functions'], 'cefr': u['cefr'],
                'itemIds': own + glue + words + [s['id'] for s in sents[: u.get('sentences', 15)]],
                **({'grammar': u['grammar']} if u.get('grammar') else {}),
                'textIds': text_ids, 'dialogueId': dialogue['id'],
            })
        print(f'units: {len(self.unit_out)}, dialogues: {len(self.dialogues)}, texts: {len(self.texts)}')

    def attach_audio(self):
        cache = AudioCache(self.lang)
        policy = self.cfg['audio_speakers']
        voices = [v for v, _ in self.cfg['piper_voices']]
        vlic = dict(self.cfg['piper_voices'])
        native = cache.native([(it['_audio'][0][0], it['_audio_url']) for it in self.sentence_pool if it['_audio']])
        slow = sum(1 for it in self.sentence_pool if it['_audio'] and 'audio.tatoeba.org' not in it['_audio_url'])
        print(f'audio: {len(native)} native clips ready ({slow} needed the slow per-recording endpoint)')
        jobs: list[tuple[str, str]] = []
        tts_targets: list[tuple[dict, str, str]] = []  # (holder, key, voice)

        def want(holder: dict, key: str, text: str, voice: str):
            jobs.append((voice, text))
            tts_targets.append((holder, key, voice, text))

        for it in self.items.values():
            a = it.pop('_audio', None)
            it.pop('_lemmas', None)
            it.pop('_audio_url', None)
            if a and a[0][0] in native:
                h, ms = native[a[0][0]]
                it['audio'] = [{'file': f'audio/{h}.m4a', 'origin': 'native', 'speaker': a[0][1], 'license': a[0][2], 'durationMs': ms}]
            elif it['kind'] in ('word', 'chunk', 'filler', 'reduction') or it['kind'] == 'sentence':
                want(it, 'audio', it['text'], voices[0] if it['kind'] != 'sentence' else voices[len(it['text']) % len(voices)])
        for i, d in enumerate(self.dialogues):
            npc_voice = voices[i % len(voices)]
            for n in d['nodes'].values():
                want(n['npc'], 'audio', n['npc']['text'], npc_voice)
                if 'fallback' in n:
                    want(n['fallback'], 'audio', n['fallback']['text'], npc_voice)
        for t in self.texts:
            if t['type'] in ('story', 'news', 'chat', 'message', 'post'):
                want(t, 'audio', _speakable(t['body']), voices[1 % len(voices)])

        voices_dir = WORK / 'voices'
        synth = cache.tts(jobs, voices_dir)
        for holder, key, voice, text in tts_targets:
            h, ms = synth[(voice, text)]
            ref = {'file': f'audio/{h}.m4a', 'origin': 'tts', 'speaker': voice, 'license': vlic[voice], 'durationMs': min(ms, 30000)}
            if key == 'audio' and 'kind' in holder:
                holder['audio'] = [ref]
            else:
                holder[key] = ref
        self.cache = cache
        n_native = sum(1 for i in self.items.values() if i.get('audio') and i['audio'][0]['origin'] == 'native')
        print(f'audio: {n_native} native clips, {len(set(jobs))} TTS clips')

    def dictionary_out(self) -> dict:
        top = sorted(self.ranks, key=self.ranks.get)[:15000]
        keep = {w for w in top if ' ' not in w and not set(self.entries[w]['tags']) & VULGAR}
        entries = {w: {'g': self.entries[w]['g'][:3], **({'ipa': self.entries[w]['ipa']} if 'ipa' in self.entries[w] else {}), 'pos': self.entries[w]['pos']} for w in keep}
        forms = {f: l for f, l in self.forms.items() if l in keep and f in self.word_counts}
        return {'entries': entries, 'forms': forms}

    def write(self):
        version = self.cfg.get('version', '1.0.0')
        out = PACKS / self.lang / version
        if out.exists():
            shutil.rmtree(out)
        (out / 'audio').mkdir(parents=True)
        items = sorted(self.items.values(), key=lambda i: (['word', 'chunk', 'filler', 'reduction', 'sentence'].index(i['kind']), i['difficulty']))
        files = {
            'items.json': {'items': items},
            'units.json': {'units': self.unit_out},
            'dialogues.json': {'dialogues': self.dialogues},
            'texts.json': {'texts': self.texts},
            'dict.json': self.dictionary_out(),
        }
        meta = {}
        for name, data in files.items():
            raw = json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode()
            (out / name).write_bytes(raw)
            meta[name] = {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}
        used = set()
        for blob in (items, self.dialogues, self.texts):
            used |= set(regex.findall(r'audio/([0-9a-f]{16})\.m4a', json.dumps(blob)))
        audio_bytes = 0
        for h in used:
            shutil.copyfile(self.cache.path(h), out / 'audio' / f'{h}.m4a')
            audio_bytes += self.cache.path(h).stat().st_size
        manifest = {
            'schemaVersion': 1, 'lang': self.lang, 'version': version, 'builtAt': datetime.now(timezone.utc).isoformat(timespec='seconds'),
            'counts': {k: sum(1 for i in items if i['kind'] == k) for k in ('word', 'chunk', 'filler', 'reduction', 'sentence')}
            | {'units': len(self.unit_out), 'dialogues': len(self.dialogues), 'texts': len(self.texts), 'dict': len(files['dict.json']['entries'])},
            'files': meta, 'audioBytes': audio_bytes, 'audioFiles': len(used), 'sources': self.cfg['sources'],
        }
        (out / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=1))
        # point the app at the new pack
        lang_file = LANGUAGES / f'{self.lang}.json'
        app_cfg = json.loads(lang_file.read_text())
        app_cfg['packVersion'] = version
        lang_file.write_text(json.dumps(app_cfg, ensure_ascii=False, indent=2) + '\n')
        json_mb = sum(m['bytes'] for m in meta.values()) / 1e6
        print(f'wrote {out.relative_to(PACKS.parent.parent)}: {len(items)} items, JSON {json_mb:.1f} MB, audio {audio_bytes / 1e6:.1f} MB in {len(used)} files')


def _speakable(body: str) -> str:
    # Drop chat-style "Name:" prefixes and emoji so TTS reads only the words.
    body = regex.sub(r'^\s*[\p{L} ]{1,20}:\s*', '', body, flags=regex.MULTILINE)
    return regex.sub(r'[\p{Extended_Pictographic}]', '', body).strip()


def build(cfg: dict) -> None:
    b = Builder(cfg)
    b.load_sources()
    b.authored()
    b.chunks()
    b.reductions()
    b.sentences()
    b.words()
    b.assemble_units()
    b.attach_audio()
    b.write()
