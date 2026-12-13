"""Audio: download native recordings, synthesize TTS, encode everything to small mono AAC (.m4a).

Native clips are only transcoded, never trimmed or retimed: some are CC BY-NC-ND (no derivatives),
which permits format changes only. Slow playback is done at runtime (playbackRate), not baked in.
"""
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
import wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import certifi

from .fetch import SSL, UA
from .paths import WORK
from .text import short_hash

FFMPEG = os.environ.get('FFMPEG', '/opt/homebrew/bin/ffmpeg')
FFPROBE = os.environ.get('FFPROBE', '/opt/homebrew/bin/ffprobe')
ENCODE = ['-ac', '1', '-ar', '24000', '-c:a', 'aac_at', '-b:a', '32k', '-movflags', '+faststart']


def _encode(src: Path, dest: Path) -> None:
    subprocess.run([FFMPEG, '-loglevel', 'error', '-y', '-i', str(src), *ENCODE, str(dest)], check=True)


def duration_ms(path: Path) -> int:
    out = subprocess.run(
        [FFPROBE, '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(path)],
        check=True, capture_output=True, text=True,
    ).stdout
    return round(float(out) * 1000)


class AudioCache:
    """Encoded clips live in work/<lang>/audio/<hash>.m4a; the build copies only the ones a pack uses."""

    def __init__(self, lang: str):
        self.dir = WORK / lang / 'audio'
        self.dir.mkdir(parents=True, exist_ok=True)
        self.meta_path = WORK / lang / 'audio_meta.json'
        self.meta: dict[str, int] = json.loads(self.meta_path.read_text()) if self.meta_path.exists() else {}

    def path(self, h: str) -> Path:
        return self.dir / f'{h}.m4a'

    def save_meta(self) -> None:
        self.meta_path.write_text(json.dumps(self.meta))

    def _finish(self, h: str) -> tuple[str, int]:
        if h not in self.meta:
            self.meta[h] = duration_ms(self.path(h))
        return h, self.meta[h]

    def native(self, clips: list[tuple[str, str]], workers: int = 4) -> dict[str, tuple[str, int]]:
        """[(audio id, download url)] -> {audio id: (hash, durationMs)}. Polite: a few parallel requests."""
        todo = sum(1 for aid, _ in clips if not self.path(short_hash('tatoeba-audio', aid)).exists())
        print(f'audio: {len(clips) - todo} native clips cached, {todo} to download', flush=True)
        done = [0]

        def one(clip: tuple[str, str]):
            aid, url = clip
            h = short_hash('tatoeba-audio', aid)
            if not self.path(h).exists():
                req = urllib.request.Request(url, headers=UA)
                for attempt in range(3):
                    try:
                        with urllib.request.urlopen(req, timeout=60, context=SSL) as r, tempfile.NamedTemporaryFile(suffix='.mp3') as tmp:
                            tmp.write(r.read())
                            tmp.flush()
                            _encode(Path(tmp.name), self.path(h))
                        done[0] += 1
                        if done[0] % 25 == 0 or done[0] == todo:
                            print(f'audio: downloaded {done[0]}/{todo}', flush=True)
                        break
                    except Exception:
                        if attempt == 2:
                            print(f'audio: gave up on {url}', flush=True)
                            return aid, None
                        time.sleep(2 * (attempt + 1))
            return aid, self._finish(h)

        with ThreadPoolExecutor(workers) as ex:
            results = dict(r for r in ex.map(one, clips) if r[1])
        self.save_meta()
        return results

    def tts(self, jobs: list[tuple[str, str]], voices_dir: Path, workers: int = 4) -> dict[tuple[str, str], tuple[str, int]]:
        """(voice, text) -> (hash, durationMs), synthesized with Piper."""
        from piper import PiperVoice

        todo = [(v, t) for v, t in jobs if not self.path(short_hash('tts', v, t)).exists()]
        loaded = {v: PiperVoice.load(str(ensure_voice(voices_dir, v))) for v in {v for v, _ in todo}}

        def one(job):
            v, t = job
            h = short_hash('tts', v, t)
            with tempfile.NamedTemporaryFile(suffix='.wav') as tmp:
                with wave.open(tmp.name, 'wb') as w:
                    loaded[v].synthesize_wav(t, w)
                _encode(Path(tmp.name), self.path(h))

        # Piper inference is single-threaded per call; a small pool keeps the CPU busy.
        with ThreadPoolExecutor(workers) as ex:
            list(ex.map(one, todo))
        out = {(v, t): self._finish(short_hash('tts', v, t)) for v, t in jobs}
        self.save_meta()
        return out


def ensure_voice(voices_dir: Path, voice: str) -> Path:
    model = voices_dir / f'{voice}.onnx'
    if not model.exists():
        voices_dir.mkdir(parents=True, exist_ok=True)
        env = {**os.environ, 'SSL_CERT_FILE': certifi.where()}
        subprocess.run([sys.executable, '-m', 'piper.download_voices', voice, '--data-dir', str(voices_dir)], check=True, env=env)
    return model
