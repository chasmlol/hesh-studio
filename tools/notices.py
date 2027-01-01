"""Collect third-party notices alongside a desktop installation."""
from pathlib import Path
import json
import subprocess

help_dir = Path('target/desktop-docs')
metadata = json.loads(subprocess.check_output([
    'cargo', 'metadata', '--locked', '--manifest-path', 'src-tauri/Cargo.toml',
    '--format-version', '1', '--filter-platform', 'x86_64-pc-windows-msvc',
]))
with (help_dir / 'Studio licenses.txt').open('w', encoding='utf8') as out:
    for name in ['earcut', 'lucide', '@fontsource-variable/inter', 'fflate', 'polygon-clipping',
                 'robust-predicates', 'splaytree', '@tauri-apps/api']:
        folder = Path('node_modules') / name
        licenses = sorted(folder.glob('LICENSE*')) or [folder / 'Readme.md']
        print(name, file=out)
        for path in licenses:
            print(path.read_text(encoding='utf8').split('## License')[-1], file=out)
    print('Dirt, leak, damage and road paint decals use materials from ambientCG.com (CC0).\n', file=out)
    for package in metadata['packages']:
        if package['source'] is None:
            continue
        folder = Path(package['manifest_path']).parent
        print(package['name'], package['version'], package['license'] or '', file=out)
        print(package['repository'] or 'https://crates.io/crates/' + package['name'], file=out)
        for path in sorted(folder.iterdir()):
            if path.is_file() and path.name.upper().startswith(('LICENSE', 'LICENCE', 'NOTICE', 'COPYING')):
                print(path.read_text(encoding='utf8', errors='replace'), file=out)
        print(file=out)
