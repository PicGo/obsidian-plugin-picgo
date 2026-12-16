"""Stage standalone Obsidian assets and a verified installation ZIP in a fresh dist/."""

import json
from pathlib import Path
import re
from shutil import copyfile
import sys
from zipfile import ZIP_DEFLATED, ZipFile


def verify(archive: Path, files: list[Path]) -> None:
    expected = {f'picgo/{file.name}': file for file in files}
    with ZipFile(archive) as package:
        if sorted(package.namelist()) != sorted(expected):
            raise ValueError('Unexpected installation ZIP entries')
        for name, file in expected.items():
            # Reading the entire entry also checks its CRC.
            if package.read(name) != file.read_bytes():
                raise ValueError(f'ZIP does not match standalone asset: {name}')


def prepare(tag: str, root: Path) -> None:
    try:
        manifest = json.loads((root / 'manifest.json').read_text(encoding='utf-8'))
    except (OSError, ValueError) as error:
        raise ValueError(f'Cannot read manifest.json: {error}') from error
    number = r'(?:0|[1-9][0-9]*)'
    if not re.fullmatch(fr'{number}\.{number}\.{number}(?:-alpha)?', tag) or tag != manifest['version']:
        raise ValueError(f'Expected x.y.z or x.y.z-alpha matching manifest version {manifest["version"]}')
    if manifest['id'] != 'picgo':
        raise ValueError('Plugin id must match the picgo/ installation directory')
    if not (root / 'main.js').stat().st_size:
        raise ValueError('Empty main.js')

    dist = root / 'dist'
    dist.mkdir()  # Refuse stale output: every file here is published.
    files = [dist / 'main.js', dist / 'manifest.json']
    if (root / 'styles.css').is_file():
        files.append(dist / 'styles.css')
    archive = dist / f'picgo-{tag}.zip'
    with ZipFile(archive, 'x', compression=ZIP_DEFLATED) as package:
        for file in files:
            copyfile(root / file.name, file)
            package.write(file, f'picgo/{file.name}')
    verify(archive, files)


if __name__ == '__main__':
    prepare(sys.argv[1], Path.cwd())
