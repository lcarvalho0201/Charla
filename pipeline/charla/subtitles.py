"""Spoken frequency of known multi-word phrases, counted over subtitle lines.

Only candidate phrases (dictionary multi-word entries + curated chunks) are counted, so memory stays
proportional to the candidate list rather than to every n-gram in 6M lines.
"""
import json
from collections import Counter
from pathlib import Path

from .paths import WORK
from .text import tokens


def phrase_counts(lang: str, path: Path, candidates: set[str]) -> dict[str, int]:
    cache = WORK / lang / 'phrase_counts.json'
    if cache.exists():
        cached = json.loads(cache.read_text())
        if set(cached['candidates']) >= candidates:
            return cached['counts']
    by_len: dict[int, set[tuple[str, ...]]] = {}
    for c in candidates:
        t = tuple(tokens(c))
        if 2 <= len(t) <= 5:
            by_len.setdefault(len(t), set()).add(t)
    counts: Counter = Counter()
    with open(path, encoding='utf-8') as f:
        for line in f:
            t = tokens(line)
            for n, wanted in by_len.items():
                for i in range(len(t) - n + 1):
                    gram = tuple(t[i : i + n])
                    if gram in wanted:
                        counts[' '.join(gram)] += 1
    out = dict(counts)
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps({'candidates': sorted(candidates), 'counts': out}, ensure_ascii=False))
    return out


def count_patterns(path: Path, patterns: dict[str, str]) -> dict[str, int]:
    """Occurrences of regex patterns (e.g. reductions like pa' or 'tá) in subtitle lines."""
    import regex

    compiled = {k: regex.compile(p, regex.IGNORECASE) for k, p in patterns.items()}
    counts: Counter = Counter()
    with open(path, encoding='utf-8') as f:
        for line in f:
            for k, rx in compiled.items():
                if rx.search(line):
                    counts[k] += 1
    return dict(counts)
