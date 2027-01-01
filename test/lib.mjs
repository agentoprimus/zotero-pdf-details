// Small PDFs for the tests (from the outside review of 2027-01-01)
import { createRequire } from 'node:module'; import { writeFileSync, mkdtempSync, rmSync } from 'node:fs'; import { spawnSync } from 'node:child_process'; import { tmpdir } from 'node:os';
const { DOMParser: P, XMLSerializer } = createRequire(process.env.XMLDOM ?? import.meta.url)('@xmldom/xmldom');
class DOMParser extends P { constructor() { super({ onError: (l, m) => { if (l !== 'warning') throw new Error(m); } }); } }
export const dom = { DOMParser, XMLSerializer };
export const B = (s) => Uint8Array.from(Buffer.from(s, 'latin1')), S = (b) => Buffer.from(b).toString('latin1');
// objs: {num: body}; opts: size, free: [nums listed free], trailer extra, pre (junk), tail
export function build(objs, o = {}) {
  let s = (o.pre ?? '') + '%PDF-1.7\n', sh = (o.pre ?? '').length, off = {};
  for (const [n, b] of Object.entries(objs)) { off[n] = s.length - sh; s += `${n} 0 obj\n${b}\nendobj\n`; }
  const size = o.size ?? Math.max(...Object.keys(objs).map(Number)) + 1, at = s.length - sh; s += `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let i = 1; i < size; i++) s += off[i] && !(o.hide ?? []).includes(i) ? String(off[i]).padStart(10, '0') + ' 00000 n \n' : '0000000000 00000 f \n';
  s += `trailer\n<</Size ${size}/Root 1 0 R${o.trailer ?? ''}>>\nstartxref\n${at}\n%%EOF\n`; return { s, off, at };
}
export const st = (d, x) => `<<${d}/Length ${x.length}>>\nstream\n${x}\nendstream`;
export const base = (extra = {}, cat = '', page = '/Contents 4 0 R') => ({ 1: `<</Type/Catalog/Pages 2 0 R${cat}>>`, 2: '<</Type/Pages/Kids[3 0 R]/Count 1>>', 3: `<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Resources<</Font<</F 5 0 R>>>>${page}>>`, 4: st('', 'BT /F 18 Tf 20 100 Td (Hello page) Tj ET'), 5: '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>', ...extra });
export const W = { title: 'New title', authors: ['Ann One', 'Bob Two'], date: '2026', doi: '10.1/x' };
export const xmp = (inner, attrs = '') => `<?xpacket begin="\xef\xbb\xbf" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" ${attrs}>${inner}</rdf:Description></rdf:RDF></x:xmpmeta>\n${' '.repeat(200)}<?xpacket end="w"?>`;
const dir = mkdtempSync((process.env.TMPDIR ?? tmpdir()) + '/zpdf-t.'); process.on('exit', () => rmSync(dir, { recursive: true }));
export const save = (n, b) => { writeFileSync(`${dir}/${n}`, b); return `${dir}/${n}`; };
export const sh = (c, ...a) => { const r = spawnSync(c, a, { timeout: 20000 }); return (r.stdout + '' + r.stderr).trim() + (r.status ? ` [exit ${r.status}]` : ''); };
