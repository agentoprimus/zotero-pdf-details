// What to write into one file, and how to take it out again. Independent of Zotero.
import { checksum, Pdf, PdfError } from './pdf.mjs';
import { clean, current, decode, merge } from './xmp.mjs';

const MARK = '%ZoteroPdfDetails ';
const ascii = (b) => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return s; };

/** Length of the file before our last change, or -1: only if the change is ours and nobody has touched or added anything since. */
export async function originalLength(b) {
	const from = Math.max(0, b.length - 8_000_000), tail = ascii(b.subarray(from)), i = tail.lastIndexOf('\n' + MARK), m = i < 0 ? null : /^\n%ZoteroPdfDetails (\d+) (\d+) ([0-9a-f]{64})\n/.exec(tail.slice(i, i + 140));
	if (!m || +m[1] !== from + i) return -1;
	const end = from + i + +m[2]; if (end > b.length || b.length - end > 2 || !/^[\r\n]*$/.test(tail.slice(end - from))) return -1; // some programs add a line end
	return await checksum(b.subarray(from + i + m[0].length, end)) === m[3] ? +m[1] : -1;
}

/** An Info text as people read it. */
function infoText(o) {
	if (o?.t !== 'string') return '';
	let b;
	if (o.hex) { const h = o.raw.replace(/[^0-9a-fA-F]/g, ''); b = [...(h.length % 2 ? h + '0' : h).matchAll(/../g)].map((x) => parseInt(x[0], 16)); } else {
		const s = o.raw.slice(1, -1).replace(/\\(\r\n|[0-7]{1,3}|[^])/g, (_, e) => (/^[0-7]/.test(e) ? String.fromCharCode(parseInt(e, 8) & 255) : { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '\n': '', '\r': '', '\r\n': '' }[e] ?? e));
		b = [...s].map((c) => c.charCodeAt(0));
	}
	const u = new Uint8Array(b), as = (enc) => new TextDecoder(enc).decode(u).replace(/\0+$/, '').trim();
	return u[0] === 0xfe && u[1] === 0xff ? as('utf-16be') : u[0] === 0xff && u[1] === 0xfe ? as('utf-16le') : u[0] === 0xef && u[1] === 0xbb ? as('utf-8') : as('windows-1252');
}

const state = (info, x) => ({ title: infoText(info.get('Title')), authors: infoText(info.get('Author')), xt: x.title, xa: x.authors, date: x.date, doi: x.doi || (/^doi:/i.test(x.identifier) ? x.identifier.slice(4) : '') });
const NOTHING = { title: '', authors: [], date: '', doi: '', identifier: '', pdfa: 0 };

/**
 * Looks at a file. want: {title, authors: [], date, doi}.
 * Returns {before: {title, authors, date, doi}, undo: original length or -1, same: nothing to change, add: () => what to put after the first `keep` bytes}.
 */
export async function plan(b, want, dom, now) {
	const undo = await originalLength(b), base = undo >= 0 ? b.subarray(0, undo) : b; // our own earlier change is replaced, not added to
	const look = async (pdf) => { const packet = await pdf.xmp(), text = packet ? decode(packet) : '', info = new Map(); for (const [k, v] of await pdf.info()) info.set(k, await pdf.value(v)); return { text, info, x: packet ? current(text, dom) : NOTHING }; };
	const shown = await Pdf.open(b), is = await look(shown), pdf = undo >= 0 ? await Pdf.open(base) : shown, old = undo >= 0 ? await look(pdf) : is, cur = state(is.info, is.x);
	const w = { title: clean(want.title ?? ''), authors: (want.authors ?? []).map(clean).filter(Boolean), date: clean(want.date ?? ''), doi: clean(want.doi ?? '') }, names = w.authors.join('; ');
	if (!w.title) throw new PdfError('no-title', 'The item has no title.');
	const fields = old.x.pdfa >= 4 ? null : { Title: w.title, ...(names ? { Author: names } : {}) }, packet = merge(old.text, w, dom, now), will = state(old.info, current(packet, dom));
	if (fields) { will.title = w.title; if (names) will.authors = names; }
	const before = { title: cur.title || cur.xt, authors: cur.authors || cur.xa.join('; '), date: cur.date, doi: cur.doi };
	const result = { before, undo, keep: base.length, same: JSON.stringify(cur) === JSON.stringify(will) };
	if (result.same) return result;
	result.add = async () => {
		const add = await pdf.append(fields, packet, MARK), out = new Uint8Array(base.length + add.length); out.set(base); out.set(add, base.length);
		// Read it back before anybody writes it to a disk
		const c = await look(await Pdf.open(out)); if (JSON.stringify(state(c.info, c.x)) !== JSON.stringify(will) || await originalLength(out) !== base.length) throw new PdfError('check', 'The changed file did not read back correctly, so it was not written.');
		return out;
	};
	return result;
}
