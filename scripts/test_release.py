"""Offline release checks; no GitHub token or Git tags required."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from zipfile import BadZipFile, ZipFile

from release import prepare, verify


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.dist = self.root / 'dist'
        self.archive = self.dist / 'picgo-1.2.3.zip'
        (self.root / 'manifest.json').write_text('{"id":"picgo","version":"1.2.3"}')
        (self.root / 'main.js').write_bytes(b'// plugin\n')
        (self.root / 'data.json').write_text('private')

    def check_assets(self, names):
        prepare('1.2.3', self.root)
        self.assertTrue(self.archive.is_file())
        self.assertCountEqual([p.name for p in self.dist.iterdir()], [*names, 'picgo-1.2.3.zip'])
        with ZipFile(self.archive) as archive:
            self.assertCountEqual(archive.namelist(), ['picgo/' + name for name in names])
            for name in names:
                expected = (self.root / name).read_bytes()
                self.assertEqual((self.dist / name).read_bytes(), expected)
                self.assertEqual(archive.read('picgo/' + name), expected)

    def test_only_installable_files(self):
        self.check_assets(['main.js', 'manifest.json'])

    def test_optional_styles_in_both_places(self):
        (self.root / 'styles.css').write_bytes(b'/* styles */')
        self.check_assets(['main.js', 'manifest.json', 'styles.css'])

    def test_alpha_archive_requires_an_exact_version_match(self):
        tag = '0.1.0-alpha'
        with self.assertRaises(ValueError):
            prepare(tag, self.root)
        (self.root / 'manifest.json').write_text('{"id":"picgo","version":"0.1.0-alpha"}')
        with self.assertRaises(ValueError):
            prepare('0.1.0', self.root)
        prepare(tag, self.root)
        with ZipFile(self.dist / 'picgo-0.1.0-alpha.zip') as archive:
            self.assertEqual(json.loads(archive.read('picgo/manifest.json'))['version'], tag)

    def test_wrong_version_or_invalid_tag(self):
        for tag in ['1.2.4', 'v1.2.3', '1.2.3-beta', '1.02.3', '1.2', '1/2/3']:
            with self.subTest(tag=tag):
                version = '1.2.3' if tag == '1.2.4' else tag
                (self.root / 'manifest.json').write_text(json.dumps({'id': 'picgo', 'version': version}))
                with self.assertRaises(ValueError):
                    prepare(tag, self.root)
                self.assertFalse(self.dist.exists())

    def test_missing_bundle(self):
        (self.root / 'main.js').unlink()
        with self.assertRaises(FileNotFoundError):
            prepare('1.2.3', self.root)

    def test_unreadable_manifest_reports_the_file(self):
        manifest = self.root / 'manifest.json'
        manifest.write_text('not JSON')
        with self.assertRaisesRegex(ValueError, 'manifest.json'):
            prepare('1.2.3', self.root)
        manifest.unlink()
        with self.assertRaisesRegex(ValueError, 'manifest.json'):
            prepare('1.2.3', self.root)
        self.assertFalse(self.dist.exists())

    def test_wrong_plugin_id(self):
        (self.root / 'manifest.json').write_text('{"id":"other","version":"1.2.3"}')
        with self.assertRaises(ValueError):
            prepare('1.2.3', self.root)

    def test_empty_bundle(self):
        (self.root / 'main.js').write_bytes(b'')
        with self.assertRaises(ValueError):
            prepare('1.2.3', self.root)

    def test_never_mix_in_old_artifacts(self):
        self.dist.mkdir()
        (self.dist / 'styles.css').write_bytes(b'old')
        with self.assertRaises(FileExistsError):
            prepare('1.2.3', self.root)

    def test_reject_corrupt_or_different_archive(self):
        archive = self.root / 'bad.zip'
        files = [self.root / 'main.js']
        archive.write_bytes(b'broken')
        with self.assertRaises(BadZipFile):
            verify(archive, files)
        for name, content in [('picgo/main.js', b'wrong'), ('main.js', b'// plugin\n'), ('picgo/data.json', b'extra')]:
            with self.subTest(name=name):
                with ZipFile(archive, 'w') as z:
                    if name.endswith('data.json'):
                        z.write(files[0], 'picgo/main.js')
                    z.writestr(name, content)
                with self.assertRaises(ValueError):
                    verify(archive, files)


if __name__ == '__main__':
    unittest.main()
