"""Pipeline unit tests plus validation of every built pack (SPEC §7)."""
import json

import pytest

from charla.build import _speakable, difficulty, level_of_rank
from charla.dictionary import register_of
from charla.paths import PACKS
from charla.text import short_hash, slug, tokens
from charla.validate import check_pack


def test_tokens_keep_accents_and_apostrophes():
    assert tokens('¿Me lo repites, por favor?') == ['me', 'lo', 'repites', 'por', 'favor']
    assert tokens("Voy pa' la casa") == ['voy', 'pa', 'la', 'casa']
    assert tokens('Él está aquí') == ['él', 'está', 'aquí']


def test_slug_and_hash_are_stable():
    assert slug('¿Qué onda, güey?') == 'que-onda-guey'
    assert short_hash('tts', 'v', 'hola') == short_hash('tts', 'v', 'hola')
    assert len(short_hash('x')) == 16


def test_levels_follow_frequency_rank():
    assert level_of_rank(10) == 0  # A1
    assert level_of_rank(2000) == 2  # B1
    assert level_of_rank(50000) == 4  # C1
    assert difficulty(0, 10) < difficulty(2, 2000) < difficulty(4, 50000)
    assert 600 <= difficulty(4, 10**6) <= 2200


def test_register_from_wiktionary_tags():
    assert register_of(['vulgar']) == 'slang'
    assert register_of(['colloquial', 'Mexico']) == 'informal'
    assert register_of(['formal']) == 'formal'
    assert register_of([]) == 'neutral'


def test_speakable_strips_chat_names_and_emoji():
    assert _speakable('Memo: ¿Seguimos en pie? 😩\nTú: ¡Sí!') == '¿Seguimos en pie? \n¡Sí!'


def built_packs():
    if not PACKS.exists():
        return []
    return [(lang.name, v.name) for lang in PACKS.iterdir() if lang.is_dir() for v in lang.iterdir() if v.is_dir()]


@pytest.mark.parametrize('lang,version', built_packs())
def test_built_pack_is_valid(lang, version):
    errors = check_pack(lang, version)
    assert errors == [], '\n'.join(errors[:20])


@pytest.mark.parametrize('lang,version', built_packs())
def test_pack_content_quality(lang, version):
    d = PACKS / lang / version
    items = json.loads((d / 'items.json').read_text())['items']
    units = json.loads((d / 'units.json').read_text())['units']
    kinds = {k: sum(1 for i in items if i['kind'] == k) for k in ('word', 'chunk', 'sentence', 'filler', 'reduction')}
    assert kinds['word'] >= 2000 and kinds['sentence'] >= 1500 and kinds['chunk'] >= 100
    # every item carries a licence; every native clip credits its speaker
    for i in items:
        assert i['source']['license']
        for a in i.get('audio', []):
            assert a['origin'] == 'tts' or a.get('speaker')
    # each unit has enough material for a session
    for u in units:
        assert len(u['itemIds']) >= 15, u['id']
    # recognise-only (Spain) material stays a minority
    assert sum(1 for i in items if i.get('variant') == 'recognize') < 0.15 * len(items)
