// pdfa.mjs DIR OUT: copies every PDF that says it is PDF/A to OUT/a and the changed file to OUT/b, for a validator (veraPDF)
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs'; import { dom, W } from './lib.mjs'; import { plan } from '../content/core.mjs'; import { Pdf } from '../content/pdf.mjs'; import { current, decode } from '../content/xmp.mjs';
const [, , D, O] = process.argv; mkdirSync(O + '/a', { recursive: true }); mkdirSync(O + '/b', { recursive: true }); const c = {};
for (const f of readdirSync(D).filter((x) => x.endsWith('.pdf'))) try { const b = new Uint8Array(readFileSync(D + '/' + f)), x = await (await Pdf.open(b)).xmp(), part = x ? current(decode(x), dom).pdfa : 0; if (!part) continue; const p = await plan(b, { ...W, title: 'Straße & <ok> 中文' }, dom), n = `${part}-${f}`; writeFileSync(`${O}/b/${n}`, await p.add()); writeFileSync(`${O}/a/${n}`, b); c[part] = (c[part] ?? 0) + 1; } catch { /* refused */ }
console.log(c);
