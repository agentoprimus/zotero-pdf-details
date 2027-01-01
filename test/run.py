#!/usr/bin/env python3
"""Runs the plugin in a real Zotero: run.py <Zotero program> <folder with PDFs> [folder for the results]. Exit 0 only if every check passed.
On Linux without a screen: xvfb-run -a python3 test/run.py ..."""
import glob, json, os, pathlib, shutil, subprocess, sys, tempfile, time, zipfile
here = pathlib.Path(__file__).resolve().parent.parent; exe, src = sys.argv[1], sys.argv[2]
work = os.path.realpath(sys.argv[3]) if len(sys.argv) > 3 else tempfile.mkdtemp(prefix='zpdf.')
j = lambda *a: os.path.join(work, *a); out, prof, big = j('out'), j('prof'), j('big.pdf')
for d in ('out', 'prof', 'prof/extensions', 'data', 'pdfs'): os.makedirs(j(*d.split('/')), exist_ok=True)
for f in glob.glob(os.path.join(src, '*.pdf')): shutil.copy(f, j('pdfs')) # copies: one is a linked file, which the plugin changes in place
shutil.copy(subprocess.run([sys.executable, str(here / 'build.py')], check=True, capture_output=True, text=True).stdout.strip(), j('prof', 'extensions', 'pdf-details@agentoprimus.github.io.xpi'))
with zipfile.ZipFile(j('prof', 'extensions', 'pdf-test@agentoprimus.github.io.xpi'), 'w') as z:
    for f in ('manifest.json', 'bootstrap.js'): z.write(here / 'test/driver' / f, f)
objs = [b'<</Type/Catalog/Pages 2 0 R>>', b'<</Type/Pages/Kids[3 0 R]/Count 1>>', b'<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]>>', b'<</Length 90000000>>\nstream\n' + os.urandom(90000000) + b'\nendstream']
pdf, at = b'%PDF-1.7\n', []
for i, o in enumerate(objs): at.append(len(pdf)); pdf += b'%d 0 obj\n%s\nendobj\n' % (i + 1, o)
x = len(pdf); pdf += b'xref\n0 5\n0000000000 65535 f \n' + b''.join(b'%010d 00000 n \n' % a for a in at) + b'trailer\n<</Size 5/Root 1 0 R>>\nstartxref\n%d\n%%%%EOF\n' % x
open(big, 'wb').write(pdf)
DATA = json.dumps(j('data'))
open(os.path.join(prof, 'user.js'), 'w', encoding='utf-8').write("""user_pref("extensions.autoDisableScopes", 0);
user_pref("extensions.enabledScopes", 15);
user_pref("extensions.zotero.useDataDir", true);
user_pref("extensions.zotero.dataDir", DATA_HERE);
user_pref("extensions.zotero.firstRun2", false);
user_pref("extensions.zotero.firstRunGuidance", false);
user_pref("extensions.zotero.httpServer.enabled", false);
user_pref("extensions.zotero.automaticScraperUpdates", false);
user_pref("extensions.zoteroOpenOfficeIntegration.skipInstallation", true);
user_pref("app.update.enabled", false);
user_pref("app.update.auto", false);
user_pref("app.update.url", "http://127.0.0.1:9/");
user_pref("extensions.zotero.debug.store", true);
user_pref("extensions.update.enabled", false);
""".replace('DATA_HERE', DATA))
env = {**os.environ, 'PDF_TEST_OUT': out, 'PDF_TEST_DIR': j('pdfs'), 'PDF_TEST_BIG': big}
p = subprocess.Popen([exe, '-profile', prof, '-no-remote'], env=env, stdout=open(j('log.txt'), 'wb'), stderr=subprocess.STDOUT)
res, end, text = os.path.join(out, 'result.txt'), time.time() + 240, ''
while time.time() < end:
    time.sleep(1)
    try: text = open(res, encoding='utf-8').read()
    except OSError: continue
    if '\nEND' in text: break
p.terminate()
try: p.wait(20)
except subprocess.TimeoutExpired: p.kill()
print(text); print('files:', work)
sys.exit(0 if '\nEND' in text and 'FAIL' not in text and text.count('\nok ') > 15 else 1)
