// core.mjs DIR: every PDF of a folder through plan(): write, read back, same again, other details, undo, somebody else's change on top.
import { readFileSync, readdirSync } from 'node:fs'; import { createRequire } from 'node:module'; import { plan, originalLength } from '../content/core.mjs'; import { Pdf } from '../content/pdf.mjs';
const { DOMParser: P, XMLSerializer } = createRequire(process.env.XMLDOM ?? import.meta.url)('@xmldom/xmldom'); class DOMParser extends P { constructor() { super({ onError: (l, m) => { if (l !== 'warning') throw new Error(m); } }); } }
const dom = { DOMParser, XMLSerializer }, D = process.argv[2], c = {}, add = (k, f) => (c[k] ??= []).push(f), eq = (a, b) => Buffer.compare(a, b) === 0;
const A = { title: 'Ein (sehr) \\ "langer" Titel & 中文 😀', authors: ['Jane Doe', 'Żak, O.'], date: '2026-05', doi: '10.1/x<y>' }, B = { title: 'Other', authors: [], date: '', doi: '' };
for (const f of readdirSync(D).filter((x) => x.endsWith('.pdf'))) {
	const b = new Uint8Array(readFileSync(D + '/' + f)), copy = b.slice();
	try {
		const p = await plan(b, A, dom); if (p.same) { add('nothing to do?', f); continue; }
		p.bytes = await p.add(); const bad = []; if (!eq(p.bytes.subarray(0, b.length), copy)) bad.push('original bytes changed'); if (await originalLength(p.bytes) !== b.length) bad.push('undo'); if (await originalLength(b) !== -1) bad.push('undo on a foreign file');
		const q = await plan(p.bytes, A, dom); if (!q.same) bad.push('not recognised ' + JSON.stringify(q.before)); if (q.before.title !== A.title || q.before.authors !== 'Jane Doe; Żak, O.') bad.push('reads ' + JSON.stringify(q.before));
		const r = await plan(p.bytes, B, dom); r.bytes = await r.add(); if (!eq(r.bytes.subarray(0, b.length), copy) || await originalLength(r.bytes) !== b.length) bad.push('second change not in place of the first');
		const x = await (await Pdf.open(p.bytes)).append({ Title: 'by others' }, null), o = new Uint8Array(p.bytes.length + x.length); o.set(p.bytes); o.set(x, p.bytes.length); if (await originalLength(o) !== -1) bad.push('undo would remove somebody else\'s change');
		const s = await plan(o, A, dom); if (s.same) { add('PDF/A-4, old details block left alone', f); continue; } s.bytes = await s.add(); if (!eq(s.bytes.subarray(0, o.length), o)) bad.push('change by others lost');
		add(bad.length ? 'BAD ' + bad.join(', ') : 'ok', f);
	} catch (e) { add(e.code ? 'refused: ' + e.code : 'CRASH ' + e.message, f); }
}
for (const [k, v] of Object.entries(c)) console.log(v.length, k, /^(ok|refused: (enc|sig|dam))/.test(k) ? '' : v.slice(0, 4).join(' ')); process.exit(Object.keys(c).some((k) => /^(BAD|CRASH|noth)/.test(k)) || !(c.ok?.length > 0) ? 1 : 0);
