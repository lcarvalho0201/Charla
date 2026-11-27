"""Tokenizing and normalizing text (language-agnostic Latin-script rules)."""
import hashlib
import unicodedata

import regex

WORD = regex.compile(r"[\p{L}]+(?:['’][\p{L}]+)*")


def tokens(text: str) -> list[str]:
    return [t.lower() for t in WORD.findall(text)]


def strip_accents(s: str) -> str:
    return ''.join(c for c in unicodedata.normalize('NFD', s) if unicodedata.category(c) != 'Mn')


def slug(text: str, max_len: int = 48) -> str:
    s = regex.sub(r'[^a-z0-9]+', '-', strip_accents(text.lower())).strip('-')
    return s[:max_len].rstrip('-') or 'x'


def short_hash(*parts: str) -> str:
    return hashlib.sha256('\x1f'.join(parts).encode()).hexdigest()[:16]
