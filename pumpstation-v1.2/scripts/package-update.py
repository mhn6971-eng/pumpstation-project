#!/usr/bin/env python3
"""Create (only on explicit request) a source update ZIP, without local data.

Run from any directory: python scripts/package-update.py /path/to/new-update.zip
The output must not already exist. Review the included source and documentation
for sensitive information, then validate with the app's inspectUpdateZip and build.
"""
import argparse
import json
import os
from pathlib import Path
import zipfile

APP = Path(__file__).resolve().parent.parent
ROOT_FILES = (
    '.gitignore', 'CODE-MAP_FA.md', 'CODE_ALL_FA.txt', 'README_PREVIEW_FA.md',
    'package.json', 'package-lock.json', 'next.config.ts', 'tsconfig.json',
    'eslint.config.mjs', 'postcss.config.mjs', 'drizzle.config.json',
    'launch-pumpstation.ps1', 'launch-pumpstation.vbs', 'data/roster.sample.json',
)
DIRECTORIES = ('src', 'public', 'scripts', 'audit', 'docs', 'drizzle', 'deploy')
DENIED_DIRS = {'.git', 'node_modules', '.next', '.data', '.audit', 'coverage', 'dist', 'out', 'build', '__pycache__'}


def include_file(path: Path) -> bool:
    rel = path.relative_to(APP)
    if any(p.lower() in DENIED_DIRS or p.lower().startswith('.env') for p in rel.parts):
        return False
    name = path.name.lower()
    return not (name.endswith(('.local.json', '.log', '.zip', '.pyc', '.tsbuildinfo')) or name in {'roster.local.json'})


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, help='new ZIP file path, outside the application directory')
    args = parser.parse_args()
    output = args.output.resolve()
    if output.suffix.lower() != '.zip' or output.is_relative_to(APP):
        parser.error('output must be a .zip outside the application directory')
    files = []
    for name in ROOT_FILES:
        p = APP / name
        if not p.is_file() or p.is_symlink():
            raise SystemExit(f'Missing or unsafe required file: {name}')
        files.append(p)
    for name in DIRECTORIES:
        directory = APP / name
        if not directory.is_dir() or directory.is_symlink():
            raise SystemExit(f'Missing or unsafe required directory: {name}')
        for base, dirs, filenames in os.walk(directory, followlinks=False):
            base_path = Path(base)
            for d in dirs:
                if (base_path / d).is_symlink():
                    raise SystemExit(f'Symlink not allowed: {base_path / d}')
            dirs[:] = [d for d in dirs if d.lower() not in DENIED_DIRS and not d.lower().startswith('.env')]
            for filename in filenames:
                p = base_path / filename
                if p.is_symlink():
                    raise SystemExit(f'Symlink not allowed: {p}')
                if p.is_file() and include_file(p):
                    files.append(p)
    pkg = json.loads((APP / 'package.json').read_text(encoding='utf-8'))
    lock = json.loads((APP / 'package-lock.json').read_text(encoding='utf-8'))
    if pkg.get('name') != 'pumpstation-monitoring' or pkg.get('version') != lock.get('version') or pkg.get('version') != lock.get('packages', {}).get('', {}).get('version'):
        raise SystemExit('Package name or lockfile version mismatch')
    # Stored entries avoid triggering the updater's compression-ratio protection.
    with zipfile.ZipFile(output, mode='x', compression=zipfile.ZIP_STORED) as archive:
        for file in sorted(files):
            archive.write(file, 'pumpstation-v1.2/' + file.relative_to(APP).as_posix())
    print(f'Created {output}: version {pkg["version"]}, {len(files)} files')
    print('Review contents for secrets and validate with inspectUpdateZip before delivery.')


if __name__ == '__main__':
    main()
