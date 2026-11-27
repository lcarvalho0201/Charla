"""Download source data once into pipeline/raw/<lang>/. Huge sources are streamed and trimmed."""
import bz2
import gzip
import io
import shutil
import ssl
import tarfile
import urllib.request
from pathlib import Path

import certifi

from .paths import RAW

UA = {'User-Agent': 'charla-pipeline/0.1 (personal language-learning app)'}
SSL = ssl.create_default_context(cafile=certifi.where())  # python.org builds ship without root certs


def _get(url: str):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120, context=SSL)


def download(url: str, dest: Path) -> Path:
    if dest.exists() and dest.stat().st_size > 0:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + '.part')
    with _get(url) as r, open(tmp, 'wb') as f:
        shutil.copyfileobj(r, f, 1 << 20)
    tmp.rename(dest)
    print(f'fetched {dest.name} ({dest.stat().st_size / 1e6:.1f} MB)')
    return dest


def download_bz2_text(url: str, dest: Path) -> Path:
    """Download a .bz2 file and store it decompressed."""
    if dest.exists() and dest.stat().st_size > 0:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + '.part')
    with _get(url) as r, bz2.open(r) as src, open(tmp, 'wb') as f:
        shutil.copyfileobj(src, f, 1 << 20)
    tmp.rename(dest)
    print(f'fetched {dest.name} ({dest.stat().st_size / 1e6:.1f} MB)')
    return dest


def download_tar_member(url: str, member_suffix: str, dest: Path) -> Path:
    if dest.exists() and dest.stat().st_size > 0:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    with _get(url) as r, tarfile.open(fileobj=r, mode='r|bz2') as tar:
        for m in tar:
            if m.name.endswith(member_suffix):
                with tar.extractfile(m) as src, open(dest, 'wb') as f:
                    shutil.copyfileobj(src, f, 1 << 20)
                break
    print(f'fetched {dest.name} ({dest.stat().st_size / 1e6:.1f} MB)')
    return dest


def stream_gzip_head(url: str, dest: Path, max_lines: int) -> Path:
    """Keep only the first `max_lines` lines of a remote .gz (e.g. 3 GB subtitle corpus)."""
    if dest.exists() and dest.stat().st_size > 0:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + '.part')
    with _get(url) as r, gzip.open(r, 'rt', encoding='utf-8', errors='replace') as src, open(tmp, 'w', encoding='utf-8') as f:
        for i, line in enumerate(src):
            if i >= max_lines:
                break
            f.write(line)
    tmp.rename(dest)
    print(f'fetched {dest.name} ({max_lines:,} lines)')
    return dest


def stream_gzip_filtered(url: str, dest: Path, keep) -> Path:
    """Stream a remote .gz of JSON lines, keeping lines where keep(line) is true."""
    if dest.exists() and dest.stat().st_size > 0:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + '.part')
    kept = 0
    with _get(url) as r, gzip.open(r, 'rt', encoding='utf-8') as src, open(tmp, 'w', encoding='utf-8') as f:
        for line in src:
            if keep(line):
                f.write(line)
                kept += 1
    tmp.rename(dest)
    print(f'fetched {dest.name} ({kept:,} entries kept)')
    return dest


def fetch_all(lang: str, cfg: dict) -> dict[str, Path]:
    d = RAW / lang
    tl = cfg['tatoeba']
    base = 'https://downloads.tatoeba.org/exports'
    return {
        'sentences': download_bz2_text(f'{base}/per_language/{tl}/{tl}_sentences_detailed.tsv.bz2', d / 'sentences.tsv'),
        'links': download_bz2_text(f'{base}/per_language/{tl}/{tl}-eng_links.tsv.bz2', d / 'links_eng.tsv'),
        'eng': download_bz2_text(f'{base}/per_language/eng/eng_sentences.tsv.bz2', RAW / 'eng_sentences.tsv'),
        'audio': download_tar_member(f'{base}/sentences_with_audio.tar.bz2', 'sentences_with_audio.csv', RAW / 'sentences_with_audio.csv'),
        'user_languages': download_tar_member(f'{base}/user_languages.tar.bz2', 'user_languages.csv', RAW / 'user_languages.csv'),
        'frequency': download(
            f'https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/{cfg["frequency"]}/{cfg["frequency"]}_50k.txt',
            d / 'frequency.txt',
        ),
        'subtitles': stream_gzip_head(
            f'https://object.pouta.csc.fi/OPUS-OpenSubtitles/v2024/mono/{cfg["opus"]}.txt.gz', d / 'subtitles.txt', cfg['subtitle_lines']
        ),
        # The full dictionary is 1.1 GB; keep entries with senses (filtered further at build time).
        'dictionary': stream_gzip_filtered(
            f'https://kaikki.org/dictionary/{cfg["kaikki"]}/kaikki.org-dictionary-{cfg["kaikki"]}.jsonl.gz',
            d / 'dictionary.jsonl',
            lambda line: '"senses"' in line and '"glosses"' in line,
        ),
    }
