"""Validate a built pack: JSON Schema per file plus cross-file rules (ids, audio, licences, size)."""
import hashlib
import json
import sys

from jsonschema import Draft202012Validator
from referencing import Registry, Resource

from .paths import PACKS, SCHEMAS

MAX_PACK_MB = 150  # SPEC §2.3 budget


def _validator(defn: str) -> Draft202012Validator:
    schema = json.loads((SCHEMAS / 'pack.schema.json').read_text())
    registry = Registry().with_resource(schema['$id'], Resource.from_contents(schema))
    return Draft202012Validator({'$ref': f'{schema["$id"]}#/$defs/{defn}'}, registry=registry)


def check_pack(lang: str, version: str | None = None) -> list[str]:
    base = PACKS / lang
    version = version or sorted(p.name for p in base.iterdir() if p.is_dir())[-1]
    d = base / version
    errors: list[str] = []
    data = {}
    for name, defn in [('manifest.json', 'manifest'), ('items.json', 'items'), ('units.json', 'units'),
                       ('dialogues.json', 'dialogues'), ('texts.json', 'texts'), ('dict.json', 'dict')]:
        data[name] = json.loads((d / name).read_text())
        for e in _validator(defn).iter_errors(data[name]):
            errors.append(f'{name}: {"/".join(map(str, e.absolute_path))}: {e.message[:200]}')
    if errors:
        return errors

    m = data['manifest.json']
    for name, info in m['files'].items():
        raw = (d / name).read_bytes()
        if hashlib.sha256(raw).hexdigest() != info['sha256']:
            errors.append(f'manifest: sha256 mismatch for {name}')

    items = data['items.json']['items']
    ids = [i['id'] for i in items]
    if len(ids) != len(set(ids)):
        errors.append('items: duplicate ids')
    idset = set(ids)
    for i in items:
        for ex in i.get('examples', []):
            if ex not in idset:
                errors.append(f'{i["id"]}: example {ex} missing')
        if i['kind'] == 'sentence' and not i.get('audio'):
            errors.append(f'{i["id"]}: sentence without audio')

    dialogues = {x['id']: x for x in data['dialogues.json']['dialogues']}
    texts = {x['id'] for x in data['texts.json']['texts']}
    for u in data['units.json']['units']:
        for iid in u['itemIds']:
            if iid not in idset:
                errors.append(f'{u["id"]}: item {iid} missing')
        for t in u.get('textIds', []):
            if t not in texts:
                errors.append(f'{u["id"]}: text {t} missing')
        if u['dialogueId'] not in dialogues:
            errors.append(f'{u["id"]}: dialogue missing')
    for did, dl in dialogues.items():
        nodes = dl['nodes']
        if dl['start'] not in nodes:
            errors.append(f'{did}: start node missing')
        for nid, n in nodes.items():
            for r in n['responses']:
                if r['next'] is not None and r['next'] not in nodes:
                    errors.append(f'{did}/{nid}: next {r["next"]} missing')
        if not any(r['next'] is None for n in nodes.values() for r in n['responses']):
            errors.append(f'{did}: dialogue never ends')
    for t in data['texts.json']['texts']:
        for q in t['questions']:
            if q['answer'] >= len(q['options']):
                errors.append(f'{t["id"]}: answer index out of range')

    referenced = set()
    for blob in (items, list(dialogues.values()), data['texts.json']['texts']):
        for ref in _audio_refs(blob):
            referenced.add(ref['file'])
            if not (d / ref['file']).exists():
                errors.append(f'audio missing: {ref["file"]}')
    on_disk = {f'audio/{p.name}' for p in (d / 'audio').iterdir()}
    if on_disk - referenced:
        errors.append(f'{len(on_disk - referenced)} orphan audio files')
    total = sum(p.stat().st_size for p in d.rglob('*') if p.is_file()) / 1e6
    if total > MAX_PACK_MB:
        errors.append(f'pack is {total:.0f} MB (budget {MAX_PACK_MB} MB)')
    return errors


def _audio_refs(obj):
    if isinstance(obj, dict):
        if 'file' in obj and 'origin' in obj:
            yield obj
        for v in obj.values():
            yield from _audio_refs(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from _audio_refs(v)


def validate_pack(lang: str) -> None:
    errors = check_pack(lang)
    for e in errors[:50]:
        print('ERROR', e)
    print(f'{lang}: {"OK" if not errors else f"{len(errors)} errors"}')
    sys.exit(1 if errors else 0)
