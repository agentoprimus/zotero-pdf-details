#!/usr/bin/env python3
"""Packs the plugin: python3 build.py -> dist/pdf-details-<version>.xpi"""
import json, pathlib, zipfile
here = pathlib.Path(__file__).parent
version = json.loads((here / 'manifest.json').read_text())['version']
out = here / 'dist' / f'pdf-details-{version}.xpi'
out.parent.mkdir(exist_ok=True)
files = ['manifest.json', 'bootstrap.js'] + sorted(str(p.relative_to(here)) for d in ('content', 'locale') for p in (here / d).rglob('*') if p.is_file())
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for f in files: z.writestr(zipfile.ZipInfo(f, (2027, 1, 1, 0, 0, 0)), (here / f).read_bytes(), zipfile.ZIP_DEFLATED)
zot = json.loads((here / 'manifest.json').read_text())['applications']['zotero']
link = f'https://github.com/agentoprimus/zotero-pdf-details/releases/download/v{version}/{out.name}'
(here / 'dist/update.json').write_text(json.dumps({'addons': {zot['id']: {'updates': [{'version': version, 'update_link': link, 'applications': {'zotero': {k: zot[k] for k in ('strict_min_version', 'strict_max_version')}}}]}}}, indent=2) + '\n')
print(out)
