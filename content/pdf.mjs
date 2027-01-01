// Writes title, authors … into a PDF by appending to it (an "incremental update"). The original bytes are never touched:
// cutting the file at its old length gives the old file back. Anything we are not sure about is refused, never repaired.
// Needs TextDecoder and DecompressionStream (Zotero 7 and later, Node 18 and later). Own code, no libraries.

export class PdfError extends Error { constructor(code, message) { super(message); this.code = code; } }
const damaged = (why) => new PdfError('damaged', 'The file is damaged or unusual (' + why + ').');
const MAX_SECTIONS = 2000, MAX_DEPTH = 100;

const latin = (b, from = 0, to = b.length) => { let s = ''; for (let i = Math.max(0, from); i < Math.min(to, b.length); i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, Math.min(i + 8192, to, b.length))); return s; };
const bytes = (s) => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; };
const SPACE = /[\0\t\n\f\r ]/, DELIM = /[()<>[\]{}/%\0\t\n\f\r ]/;

/** Reads PDF objects out of a text in which each character is one byte. */
class Reader {
	constructor(s, pos = 0) { this.s = s; this.pos = pos; }
	space() {
		for (; this.pos < this.s.length; this.pos++) {
			const c = this.s[this.pos];
			if (c === '%') { while (this.pos < this.s.length && !/[\r\n]/.test(this.s[this.pos])) this.pos++; this.pos--; } else if (!SPACE.test(c)) return;
		}
	}
	word() { const a = this.pos; while (this.pos < this.s.length && !DELIM.test(this.s[this.pos])) this.pos++; return this.s.slice(a, this.pos); }
	/** One object: {t: type, from, to (raw text)}, for dictionaries also map (key -> object) */
	object(depth = 0) {
		if (depth > MAX_DEPTH) throw damaged('nested too deeply');
		this.space();
		const from = this.pos, c = this.s[from], done = (o) => ({ ...o, raw: this.s.slice(from, this.pos) });
		if (c === undefined) throw damaged('ends too early');
		if (c === '/') { this.pos++; const n = this.word(); return done({ t: 'name', v: n.replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))) }); }
		if (c === '(') {
			let level = 0;
			for (; this.pos < this.s.length; this.pos++) {
				const x = this.s[this.pos];
				if (x === '\\') this.pos++; else if (x === '(') level++; else if (x === ')' && !--level) { this.pos++; return done({ t: 'string' }); }
			}
			throw damaged('text without end');
		}
		if (this.s.startsWith('<<', from)) {
			this.pos += 2; const map = new Map();
			for (;;) {
				this.space();
				if (this.s.startsWith('>>', this.pos)) { this.pos += 2; return done({ t: 'dict', map }); }
				const k = this.object(depth + 1); if (k.t !== 'name') throw damaged('dictionary key');
				if (map.has(k.v)) throw damaged('dictionary key twice');
				map.set(k.v, this.object(depth + 1));
			}
		}
		if (c === '<') { const e = this.s.indexOf('>', from); if (e < 0) throw damaged('text without end'); this.pos = e + 1; return done({ t: 'string', hex: true }); }
		if (c === '[') { this.pos++; const v = []; for (;;) { this.space(); if (this.s[this.pos] === ']') { this.pos++; return done({ t: 'array', v }); } v.push(this.object(depth + 1)); } }
		const w = this.word();
		if (!w) throw damaged('unexpected character');
		if (/^\d+$/.test(w)) { // "12 0 R"?
			const m = /^[\0\t\n\f\r ]+(\d+)[\0\t\n\f\r ]+R(?![^()<>[\]{}/%\0\t\n\f\r ])/.exec(this.s.slice(this.pos, this.pos + 40));
			if (m) { this.pos += m[0].length; return done({ t: 'ref', num: +w, gen: +m[1] }); }
		}
		if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) return done({ t: 'number', v: +w });
		if (w === 'true' || w === 'false' || w === 'null') return done({ t: w === 'null' ? 'null' : 'bool', v: w === 'true' });
		throw damaged('unknown word');
	}
}

async function inflate(b) {
	const ds = new DecompressionStream('deflate'), w = ds.writable.getWriter(), r = ds.readable.getReader(), parts = []; let n = 0, failed = false;
	w.write(b).catch(() => {}); w.close().catch(() => {});
	for (;;) { let x; try { x = await r.read(); } catch { failed = true; break; } if (x.done) break; parts.push(x.value); n += x.value.length; if (n > 2e8) throw damaged('too large when unpacked'); }
	if (failed) throw damaged('packed data');
	const out = new Uint8Array(n); let p = 0; for (const x of parts) { out.set(x, p); p += x.length; } return out;
}
function unpredict(b, columns) {
	const row = columns + 1, rows = Math.floor(b.length / row), out = new Uint8Array(rows * columns);
	for (let r = 0; r < rows; r++) {
		const f = b[r * row]; if (f > 4) throw damaged('packed data');
		for (let i = 0; i < columns; i++) {
			const x = b[r * row + 1 + i], a = i ? out[r * columns + i - 1] : 0, u = r ? out[(r - 1) * columns + i] : 0, c = i && r ? out[(r - 1) * columns + i - 1] : 0;
			let p = 0; if (f === 1) p = a; else if (f === 2) p = u; else if (f === 3) p = (a + u) >> 1;
			else if (f === 4) { const q = a + u - c, pa = Math.abs(q - a), pb = Math.abs(q - u), pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? u : c; }
			out[r * columns + i] = x + p;
		}
	}
	return out;
}

export class Pdf {
	static async open(b) { const p = new Pdf(); p.b = b; await p.read(); return p; }

	/** The object at a place in the file: "12 0 obj …" */
	at(offset, num, gen) {
		for (let size = 4096; ; size *= 8) {
			const s = latin(this.b, offset, offset + size), m = /^[\0\t\n\f\r ]*(\d+)[\0\t\n\f\r ]+(\d+)[\0\t\n\f\r ]+obj/.exec(s);
			if (!m || (num !== undefined && (+m[1] !== num || +m[2] !== gen))) throw damaged(`object ${num ?? ''} is not where it should be`);
			const r = new Reader(s, m[0].length); let o;
			try { o = r.object(); r.space(); if (r.pos + 20 > s.length && offset + size < this.b.length) throw damaged('ends too early'); } catch (e) { if (offset + size >= this.b.length) throw e; if (size > 3e7) throw e; continue; }
			const st = /^stream(\r\n|\n|\r)/.exec(s.slice(r.pos, r.pos + 10));
			return { o, num: +m[1], gen: +m[2], data: st ? offset + r.pos + st[0].length : 0 };
		}
	}
	async stream(x) {
		const d = x.o.map, len = await this.value(d?.get('Length'));
		if (!x.data || len?.t !== 'number' || x.data + len.v > this.b.length) throw damaged('stream');
		if (!/^[\0\t\n\f\r ]*endstream/.test(latin(this.b, x.data + len.v, x.data + len.v + 20))) throw damaged('stream length');
		const raw = this.b.subarray(x.data, x.data + len.v); let f = await this.value(d.get('Filter')), p = await this.value(d.get('DecodeParms'));
		if (f?.t === 'array') { if (f.v.length > 1) throw damaged('packed twice'); f = f.v[0]; if (p?.t === 'array') p = p.v[0]; }
		if (!f || f.t === 'null') return raw;
		if (f.v !== 'FlateDecode') throw damaged('unknown packing');
		const out = await inflate(raw), pr = p?.map?.get('Predictor')?.v ?? 1;
		if (pr === 1) return out;
		if (pr < 10 || (p.map.get('Colors')?.v ?? 1) !== 1 || (p.map.get('BitsPerComponent')?.v ?? 8) !== 8) throw damaged('unknown packing');
		return unpredict(out, p.map.get('Columns')?.v ?? 1);
	}
	async value(o) { for (let i = 0; o?.t === 'ref'; i++) { if (i > 20) throw damaged('circle'); o = (await this.get(o.num, o.gen))?.o; } return o; }

	/** Current version of an object, or null if there is none. */
	async get(num, gen) {
		const e = this.xref.get(num); if (!e || e.free) return null;
		if (e.at !== undefined) return e.gen === gen ? this.at(this.shift + e.at, num, gen) : null;
		if (!this.packs.has(e.in)) {
			const c = this.xref.get(e.in); if (!c || c.at === undefined) throw damaged('packed objects');
			const x = this.at(this.shift + c.at, e.in, c.gen), n = x.o.map?.get('N')?.v, first = x.o.map?.get('First')?.v;
			if (x.o.map?.get('Type')?.v !== 'ObjStm' || !Number.isInteger(n) || !Number.isInteger(first)) throw damaged('packed objects');
			const s = latin(await this.stream(x)), nums = s.slice(0, first).trim().split(/[\0\t\n\f\r ]+/).map(Number); if (nums.length < 2 * n) throw damaged('packed objects');
			this.packs.set(e.in, { s, first, nums });
		}
		const k = this.packs.get(e.in), i = e.index; if (k.nums[2 * i] !== num || gen !== 0) throw damaged('packed objects');
		return { o: new Reader(k.s, k.first + k.nums[2 * i + 1]).object(), num, gen: 0, data: 0 };
	}

	async read() {
		const b = this.b, head = latin(b, 0, 1024).indexOf('%PDF-'); if (head < 0) throw new PdfError('not-pdf', 'This is not a PDF file.');
		this.shift = head; this.xref = new Map(); this.packs = new Map(); this.size = 0;
		const tail = latin(b, b.length - 2048), i = tail.lastIndexOf('startxref'), m = i < 0 ? null : /^startxref[\0\t\n\f\r ]+(\d+)[\0\t\n\f\r ]+%%EOF/.exec(tail.slice(i));
		if (!m) throw damaged('no end mark');
		if (/[^\0\t\n\f\r ]/.test(tail.slice(i + m[0].length))) throw damaged('something follows the end mark');
		this.start = +m[1];
		const seen = new Set(), todo = [this.start];
		while (todo.length) {
			const at = todo.shift(); if (seen.has(at)) continue; if (seen.size >= MAX_SECTIONS) throw damaged('too many changes'); seen.add(at);
			if (!(at >= 0) || at + head >= b.length) throw damaged('table');
			const isTable = /^[\0\t\n\f\r ]*xref/.test(latin(b, at + head, at + head + 20)), t = isTable ? this.table(at + head) : await this.xrefStream(at + head);
			if (seen.size === 1) { this.trailer = t.map; this.isTable = isTable; }
			this.size = Math.max(this.size, t.map.get('Size')?.v ?? 0);
			const more = []; for (const k of isTable ? ['XRefStm', 'Prev'] : ['Prev']) { const v = t.map.get(k); if (!v) continue; if (v.t !== 'number') throw damaged('table'); more.push(v.v); }
			todo.unshift(...more);
		}
		if (!Number.isInteger(this.size) || this.size > 8388608) throw damaged('table');
		for (const [n, e] of this.xref) if (n >= this.size) { if (e.free) continue; throw damaged('more objects than stated'); }
		if (this.trailer.has('Encrypt')) throw new PdfError('encrypted', 'The file is protected (encrypted).');
		const r = this.trailer.get('Root'), ir = this.trailer.get('Info'); if (ir?.t === 'ref' && ir.num === r?.num) throw damaged('details');
		if (r?.t !== 'ref') throw damaged('no root');
		this.root = await this.get(r.num, r.gen); if (this.root?.o.t !== 'dict' || this.root.o.map.get('Type')?.v !== 'Catalog') throw damaged('no root');
		// The way to the first page must be intact: a program that has to repair the file could find other things after our change than before.
		let node = await this.value(this.root.o.map.get('Pages'));
		for (let i = 0; node?.map?.has('Kids'); i++) { const k = await this.value(node.map.get('Kids')); if (k?.t !== 'array' || !k.v.length || i > 50) break; node = await this.value(k.v[0]); }
		if (node?.map?.get('Type')?.v !== 'Page') throw damaged('no pages');
		const info = ir?.t === 'ref' ? await this.get(ir.num, ir.gen) : null, meta = this.root.o.map.get('Metadata');
		if (info && (info.data || (info.o.t !== 'dict' && info.o.t !== 'null') || (info.o.map?.get('Type')?.v ?? 'Info') !== 'Info' || (meta?.t === 'ref' && meta.num === ir.num))) throw damaged('details');
		if (meta?.t === 'ref') { const m = await this.get(meta.num, meta.gen); if (m && (!m.data || ((await this.value(m.o.map?.get('Type')))?.v ?? 'Metadata') !== 'Metadata')) throw damaged('details'); }
		const f = await this.value(this.root.o.map.get('AcroForm')), flags = await this.value(f?.map?.get('SigFlags'));
		if (this.root.o.map.has('Perms') || (flags?.v ?? 0) & 1 || this.has('/ByteRange') || await this.signedField(f?.map?.get('Fields'))) throw new PdfError('signed', 'The file has a digital signature, and a change could make it invalid.');
	}
	/** Signature fields that are filled in, however their names are spelled. */
	async signedField(fields, depth = 0, seen = new Set()) {
		const a = await this.value(fields); if (a?.t !== 'array') return false;
		for (const k of a.v) {
			if (k.t === 'ref') { if (seen.has(k.num)) continue; seen.add(k.num); } if (seen.size > 20000 || depth > 50) throw damaged('form');
			const f = (await this.value(k))?.map; if (!f) continue;
			if ((await this.value(f.get('FT')))?.v === 'Sig' && f.has('V')) return true;
			if (f.has('Kids') && await this.signedField(f.get('Kids'), depth + 1, seen)) return true;
		}
		return false;
	}
	/** The first of four numbers in a row that no object has and no reference names: what was nothing before must not become one of our objects. */
	async freeNumber() {
		const used = new Set(), look = (s) => { for (const m of s.matchAll(/(\d{1,8})[\0\t\n\f\r ]+\d{1,5}[\0\t\n\f\r ]+(?:R(?![a-zA-Z])|obj)/g)) if (+m[1] >= this.size) used.add(+m[1]); };
		for (let i = 0; i < this.b.length; i += 1 << 20) { look(latin(this.b, i, i + (1 << 20) + 40)); if (i % (1 << 24) === 0) await new Promise((r) => setTimeout(r)); }
		for (const k of new Set([...this.xref.values()].filter((e) => e.in !== undefined).map((e) => e.in))) { const c = this.xref.get(k); if (c?.at === undefined) continue; look(latin(await this.stream(this.at(this.shift + c.at, k, c.gen)))); }
		let n = this.size; for (let i = 0; i < 4; i++) if (used.has(n + i)) { n += i + 1; i = -1; }
		if (n > 8388000) throw damaged('numbers'); return n;
	}
	has(word) { const w = bytes(word), b = this.b; outer: for (let i = b.indexOf(w[1]); i > 0; i = b.indexOf(w[1], i + 1)) { for (let k = 0; k < w.length; k++) if (b[i - 1 + k] !== w[k]) continue outer; return true; } return false; }

	/** A few packed bytes can claim millions of entries. All tables of a file count together. */
	count(n) { this.entries = (this.entries ?? 0) + n; if (this.entries > 3_000_000) throw damaged('table'); }

	table(offset) {
		let size = 65536, s = latin(this.b, offset, offset + size);
		for (;;) { const i = s.indexOf('trailer'); if (i >= 0 && i + 8192 < s.length) break; if (offset + size >= this.b.length) break; size *= 8; s = latin(this.b, offset, offset + size); }
		const r = new Reader(s, s.indexOf('xref') + 4);
		for (;;) {
			r.space(); if (s.startsWith('trailer', r.pos)) { r.pos += 7; break; }
			const a = r.word(); r.space(); const c = r.word(), first = +a, n = +c; if (!/^\d{1,8}$/.test(a) || !/^\d{1,8}$/.test(c)) throw damaged('table'); // an empty word would count as 0 and never end
			this.count(n);
			for (let i = 0; i < n; i++) {
				r.space(); const at = r.word(); r.space(); const gen = r.word(); r.space(); const k = r.word();
				if (!/^\d+$/.test(at) || !/^\d+$/.test(gen) || (k !== 'n' && k !== 'f')) throw damaged('table');
				if (!this.xref.has(first + i)) this.xref.set(first + i, k === 'f' || +at === 0 ? { free: true, gen: +gen } : { at: +at, gen: +gen });
			}
		}
		const t = r.object(); if (t.t !== 'dict') throw damaged('table'); return t;
	}
	async xrefStream(offset) {
		const x = this.at(offset), d = x.o.map, w = d?.get('W'); if (d?.get('Type')?.v !== 'XRef' || w?.t !== 'array' || w.v.length !== 3) throw damaged('table');
		const [a, c, e] = w.v.map((q) => q.v), data = await this.stream(x), ix = d.get('Index')?.v.map((q) => q.v) ?? [0, d.get('Size')?.v]; let p = 0;
		if (![a, c, e].every((q) => Number.isInteger(q) && q >= 0 && q <= 8) || a + c + e === 0 || !ix.every((q) => Number.isInteger(q) && q >= 0)) throw damaged('table');
		for (let k = 1; k < ix.length; k += 2) this.count(ix[k]);
		const num = (n, std) => { if (!n) return std; let v = 0; for (let i = 0; i < n; i++) v = v * 256 + data[p++]; return v; };
		for (let k = 0; k + 1 < ix.length; k += 2) for (let i = 0; i < ix[k + 1]; i++) {
			if (p + a + c + e > data.length) throw damaged('table');
			const t = num(a, 1), f2 = num(c, 0), f3 = num(e, 0), n = ix[k] + i;
			if (!this.xref.has(n)) this.xref.set(n, t === 0 ? { free: true, gen: f3 } : t === 1 ? { at: f2, gen: f3 } : t === 2 ? { in: f2, index: f3, gen: 0 } : { free: true, gen: 0 });
		}
		return { map: d };
	}

	/** The XMP packet as bytes, or null. */
	async xmp() { const m = this.root.o.map.get('Metadata'); if (!m || m.t === 'null') return null; const x = m.t === 'ref' ? await this.get(m.num, m.gen) : null; if (!x) return null; return this.stream(x); }
	async info() { return (await this.value(this.trailer.get('Info')))?.map ?? new Map(); }

	/** Returns the bytes to add to the end of the file. info: {Title: 'text', …}; xmp: new packet as a string, or null to leave it; info can be null too. */
	async append(info, xmp, mark = '') {
		const parts = [], entries = []; let n = this.b.length, next = await this.freeNumber();
		const add = (x) => { const c = typeof x === 'string' ? bytes(x) : x; parts.push(c); n += c.length; };
		const begin = (num, gen) => { entries.push({ num, gen, at: n - this.shift }); add(`${num} ${gen} obj\n`); };
		const dict = (map) => '<<' + [...map].map(([k, v]) => `/${k.replace(/[^!-~]|[#()<>[\]{}/%]/g, (c) => '#' + c.charCodeAt(0).toString(16).padStart(2, '0'))} ${v}`).join('\n') + '>>';
		const raw = (map) => new Map([...map].map(([k, v]) => [k, v.raw]));
		// The mark: "<mark><old length> <number of bytes added> <checksum of what follows>", filled in at the end, always equally long
		add(mark ? `\n${mark}${this.b.length} ` : '\n'); if (mark) add(' '.repeat(12 + 1 + 64) + '\n');
		const ir = this.trailer.get('Info'), old = raw(await this.info()); for (const [k, v] of Object.entries(info ?? {})) old.set(k, textString(v));
		const keep = ir?.t === 'ref' && (await this.get(ir.num, ir.gen))?.o.t === 'dict', iNum = !info ? 0 : keep ? ir.num : next++, iGen = keep ? ir.gen : 0;
		if (info) { begin(iNum, iGen); add(dict(old) + '\nendobj\n'); }
		if (xmp !== null) {
			const m = this.root.o.map.get('Metadata'), known = m?.t === 'ref' && (await this.get(m.num, m.gen)), mNum = known ? m.num : next++, mGen = known ? m.gen : 0, data = new TextEncoder().encode(xmp);
			begin(mNum, mGen); add(`<</Type/Metadata/Subtype/XML/Length ${data.length}>>\nstream\n`); add(data); add('\nendstream\nendobj\n');
			if (!known) { const c = raw(this.root.o.map); c.set('Metadata', `${mNum} ${mGen} R`); begin(this.root.num, this.root.gen); add(dict(c) + '\nendobj\n'); }
		}
		const t = new Map(); for (const k of ['Root', 'ID']) if (this.trailer.has(k)) t.set(k, this.trailer.get(k).raw);
		if (info) t.set('Info', `${iNum} ${iGen} R`); else if (ir) t.set('Info', ir.raw);
		t.set('Prev', String(this.start));
		const at = n - this.shift, byNum = (a, b) => a.num - b.num;
		if (this.isTable) {
			t.set('Size', String(next));
			add('xref\n' + entries.sort(byNum).map((e) => `${e.num} 1\n${String(e.at).padStart(10, '0')} ${String(e.gen).padStart(5, '0')} n \n`).join('') + `trailer\n${dict(t)}\nstartxref\n${at}\n%%EOF\n`);
		} else {
			entries.push({ num: next, gen: 0, at }); entries.sort(byNum); const d = new Uint8Array(entries.length * 11);
			entries.forEach((e, i) => { d[i * 11] = 1; let v = e.at; for (let k = 8; k > 0; k--) { d[i * 11 + k] = v % 256; v = Math.floor(v / 256); } d[i * 11 + 9] = e.gen >> 8; d[i * 11 + 10] = e.gen & 255; });
			t.set('Type', '/XRef'); t.set('W', '[1 8 2]'); t.set('Index', '[' + entries.map((e) => `${e.num} 1`).join(' ') + ']'); t.set('Size', String(next + 1)); t.set('Length', String(d.length));
			add(`${next} 0 obj\n${dict(t)}\nstream\n`); add(d); add(`\nendstream\nendobj\nstartxref\n${at}\n%%EOF\n`);
		}
		const out = new Uint8Array(n - this.b.length); let p = 0; for (const x of parts) { out.set(x, p); p += x.length; }
		if (mark) { const at2 = parts[0].length, rest = at2 + parts[1].length; out.set(bytes(`${String(out.length).padStart(12, '0')} ${await checksum(out.subarray(rest))}`), at2); }
		return out;
	}
}

export const checksum = async (b) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('');

/** A text as PDF writes it: plain if it is ASCII, otherwise UTF-16. */
export function textString(s) {
	if (/^[\x20-\x7e]*$/.test(s)) return '(' + s.replace(/[\\()]/g, '\\$&') + ')';
	let h = 'FEFF'; for (let i = 0; i < s.length; i++) h += s.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase(); return `<${h}>`;
}
