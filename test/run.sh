#!/bin/bash
# Runs the plugin in a real Zotero: test/run.sh <folder with Zotero> <folder with PDFs>. Exit 0 only if every check passed.
set -u
here=$(cd "$(dirname "$0")/.." && pwd); app=$(cd "$1" && pwd); src=$(cd "$2" && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/zpdf.XXXX"); export PDF_TEST_OUT=$work/out; export PDF_TEST_DIR=$work/pdfs; mkdir -p "$work/prof/extensions" "$work/data" "$work/out" "$work/pdfs"; cp "$src"/*.pdf "$work/pdfs/" # copies: one is a linked file, which the plugin changes in place
xpi=$(python3 "$here/build.py") || exit 1
export PDF_TEST_BIG=$work/big.pdf; python3 - "$PDF_TEST_BIG" <<'P'
import os, sys
objs = [b'<</Type/Catalog/Pages 2 0 R>>', b'<</Type/Pages/Kids[3 0 R]/Count 1>>', b'<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]>>', b'<</Length 90000000>>\nstream\n' + os.urandom(90000000) + b'\nendstream']
out, at = b'%PDF-1.7\n', []
for i, o in enumerate(objs): at.append(len(out)); out += b'%d 0 obj\n%s\nendobj\n' % (i + 1, o)
x = len(out); out += b'xref\n0 5\n0000000000 65535 f \n' + b''.join(b'%010d 00000 n \n' % a for a in at) + b'trailer\n<</Size 5/Root 1 0 R>>\nstartxref\n%d\n%%%%EOF\n' % x
open(sys.argv[1], 'wb').write(out)
P
cp "$xpi" "$work/prof/extensions/pdf-details@agentoprimus.github.io.xpi"
python3 -c 'import zipfile,sys
z=zipfile.ZipFile(sys.argv[2],"w"); [z.write(sys.argv[1]+"/"+f,f) for f in ("manifest.json","bootstrap.js")]; z.close()' "$here/test/driver" "$work/prof/extensions/pdf-test@agentoprimus.github.io.xpi"
cat > "$work/prof/user.js" <<P
user_pref("extensions.autoDisableScopes", 0);
user_pref("extensions.enabledScopes", 15);
user_pref("extensions.zotero.useDataDir", true);
user_pref("extensions.zotero.dataDir", "$work/data");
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
P
timeout 170 xvfb-run -a -s "-screen 0 1400x900x24" "$app/zotero" -profile "$work/prof" -no-remote > "$work/log.txt" 2>&1 &
pid=$!
for _ in $(seq 160); do sleep 1; grep -qs '^END' "$work/out/result.txt" && break; kill -0 $pid 2>/dev/null || break; done
kill $pid 2>/dev/null; wait $pid 2>/dev/null
cat "$work/out/result.txt"; echo "files: $work"
grep -qs '^END' "$work/out/result.txt" && ! grep -q '^FAIL' "$work/out/result.txt"
