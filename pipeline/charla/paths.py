from pathlib import Path

PIPELINE = Path(__file__).resolve().parent.parent
ROOT = PIPELINE.parent
RAW = PIPELINE / 'raw'          # downloads (gitignored)
WORK = PIPELINE / 'work'        # intermediate results and audio cache (gitignored)
CONTENT = PIPELINE / 'content'  # hand-written units, dialogues, texts (committed)
PACKS = ROOT / 'public' / 'packs'
SCHEMAS = ROOT / 'schemas'
LANGUAGES = ROOT / 'languages'
