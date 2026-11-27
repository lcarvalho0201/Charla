"""Spoken frequency: subtitle-based word counts (FrequencyWords) folded onto lemmas."""
from collections import Counter
from pathlib import Path


def load_word_counts(path: Path) -> dict[str, int]:
    counts = {}
    for line in path.read_text(encoding='utf-8').splitlines():
        word, _, n = line.rpartition(' ')
        if word and n.isdigit():
            counts[word.lower()] = int(n)
    return counts


def lemma_ranks(word_counts: dict[str, int], forms: dict[str, str], entries: dict) -> tuple[dict[str, int], dict[str, int]]:
    """Returns (lemma -> rank, word form -> rank of its lemma). Rank 1 = most frequent."""
    lemma_counts: Counter = Counter()
    for w, n in word_counts.items():
        lemma = w if w in entries else forms.get(w)
        if lemma and lemma in entries:
            lemma_counts[lemma] += n
    ranks = {lemma: i + 1 for i, (lemma, _) in enumerate(lemma_counts.most_common())}
    form_rank = {w: ranks[forms.get(w, w)] for w in word_counts if forms.get(w, w) in ranks}
    return ranks, form_rank
