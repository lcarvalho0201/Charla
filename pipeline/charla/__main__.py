"""CLI: python -m charla {fetch|build|validate} <lang>   (run from pipeline/)"""
import argparse
import json



from .paths import LANGUAGES, PIPELINE
from .yamlload import load as load_yaml


def load_config(lang: str) -> dict:
    cfg = load_yaml((PIPELINE / 'langs' / f'{lang}.yaml').read_text())
    cfg['app'] = json.loads((LANGUAGES / f'{lang}.json').read_text())
    cfg['lang'] = lang
    return cfg


def main() -> None:
    ap = argparse.ArgumentParser(prog='charla')
    ap.add_argument('command', choices=['fetch', 'build', 'validate'])
    ap.add_argument('lang')
    args = ap.parse_args()
    cfg = load_config(args.lang)
    if args.command == 'fetch':
        from .fetch import fetch_all

        fetch_all(args.lang, cfg)
    elif args.command == 'build':
        from .build import build

        build(cfg)
    else:
        from .validate import validate_pack

        validate_pack(args.lang)


if __name__ == '__main__':
    main()
