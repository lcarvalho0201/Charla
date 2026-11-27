"""Tatoeba sentences with English translations and permissively usable native audio."""
from dataclasses import dataclass, field
from pathlib import Path


@dataclass
class Sentence:
    id: str
    text: str
    owner: str
    translations: list[str] = field(default_factory=list)
    audio: list[tuple[str, str, str]] = field(default_factory=list)  # (audio_id, speaker, license)
    recordings: int = 0  # all recordings of this sentence, any licence


def load(paths: dict[str, Path], audio_policy: dict) -> dict[str, Sentence]:
    """Sentences that have at least one English translation. audio_policy: speaker -> settings."""
    sents: dict[str, Sentence] = {}
    with open(paths['sentences'], encoding='utf-8') as f:
        for line in f:
            p = line.rstrip('\n').split('\t')
            if len(p) >= 4:
                sents[p[0]] = Sentence(p[0], p[2].strip(), p[3])

    links: dict[str, list[str]] = {}
    with open(paths['links'], encoding='utf-8') as f:
        for line in f:
            a, b = line.rstrip('\n').split('\t')[:2]
            if a in sents:
                links.setdefault(a, []).append(b)
    wanted = {e for es in links.values() for e in es}
    eng: dict[str, str] = {}
    with open(paths['eng'], encoding='utf-8') as f:
        for line in f:
            i, _, rest = line.partition('\t')
            if i in wanted:
                eng[i] = rest.partition('\t')[2].rstrip('\n')
    for sid, eids in links.items():
        sents[sid].translations = sorted({eng[e] for e in eids if e in eng}, key=len)[:3]

    with open(paths['audio'], encoding='utf-8') as f:
        for line in f:
            p = line.rstrip('\n').split('\t')
            # columns: sentence id, audio id, username, license, attribution url
            if len(p) >= 4 and p[0] in sents:
                sents[p[0]].recordings += 1
                if p[2] in audio_policy and p[3] == audio_policy[p[2]]['license']:
                    sents[p[0]].audio.append((p[1], p[2], p[3]))
    return {k: s for k, s in sents.items() if s.translations}
