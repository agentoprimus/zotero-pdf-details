// Puts title, authors, year and DOI into a PDF's XMP packet and leaves everything else in it alone.
// dom: { DOMParser, XMLSerializer }, the browser's own in Zotero.
import { PdfError } from './pdf.mjs';

const NS = { rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#', dc: 'http://purl.org/dc/elements/1.1/', prism: 'http://prismstandard.org/namespaces/basic/2.0/', xmp: 'http://ns.adobe.com/xap/1.0/', pdfaid: 'http://www.aiim.org/pdfa/ns/id/', x: 'adobe:ns:meta/' };
const EMPTY = `<x:xmpmeta xmlns:x="${NS.x}"><rdf:RDF xmlns:rdf="${NS.rdf}"><rdf:Description rdf:about=""/></rdf:RDF></x:xmpmeta>`;
const odd = () => new PdfError('xmp', 'The details already stored in the file (XMP) can\'t be read.');

export function decode(b) {
	const enc = b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0 && b[1] === 0x3c ? 'utf-16be' : b[0] === 0x3c && b[1] === 0 ? 'utf-16le' : 'utf-8';
	try { return new TextDecoder(enc, { fatal: true }).decode(b); } catch { throw odd(); }
}
/** Characters XML can't hold would make the whole packet unreadable. */
export const clean = (s) => s.replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, ' ').replace(/\s+/g, ' ').trim();

function read(packet, dom) {
	if (/<!DOCTYPE|<!ENTITY/i.test(packet)) throw odd();
	const body = packet.replace(/^\ufeff/, '').replace(/<\?xpacket[^]*?\?>/g, '').replace(/^\s*<\?xml[^]*?\?>/, '').replace(/\0+\s*$/, '').trim();
	let doc; try { doc = new dom.DOMParser().parseFromString(body || EMPTY, 'text/xml'); } catch { throw odd(); }
	if (!doc?.documentElement || doc.getElementsByTagName('parsererror').length) throw odd();
	const rdf = doc.getElementsByTagNameNS(NS.rdf, 'RDF'); if (rdf.length !== 1) throw odd();
	return { doc, rdf: rdf[0] };
}
const kids = (n) => [...n.childNodes].filter((c) => c.nodeType === 1);
const descriptions = (rdf) => kids(rdf).filter((c) => c.namespaceURI === NS.rdf && c.localName === 'Description');

/** What the packet says now: {title, authors: [], date, doi} */
export function current(packet, dom) {
	const { rdf } = read(packet, dom), get = (ns, name) => { for (const d of descriptions(rdf)) { const e = kids(d).find((c) => c.namespaceURI === ns && c.localName === name); if (e) { const li = [...e.getElementsByTagNameNS(NS.rdf, 'li')]; return li.length ? li.map((x) => x.textContent.trim()) : [e.textContent.trim()]; } const a = d.getAttributeNS(ns, name); if (a) return [a]; } return []; };
	return { title: get(NS.dc, 'title')[0] ?? '', authors: get(NS.dc, 'creator'), date: get(NS.dc, 'date')[0] ?? '', doi: get(NS.prism, 'doi')[0] ?? '', identifier: get(NS.dc, 'identifier')[0] ?? '', pdfa: +(get(NS.pdfaid, 'part')[0] ?? 0) };
}

/** New packet. want: {title, authors, date, doi}; what is missing or empty stays as it is. */
export function merge(packet, want, dom, now = new Date()) {
	const { doc, rdf } = read(packet ?? '', dom), ds = descriptions(rdf);
	let d = ds[0]; if (!d) { d = doc.createElementNS(NS.rdf, 'rdf:Description'); d.setAttributeNS(NS.rdf, 'rdf:about', ''); rdf.appendChild(d); }
	const put = (prefix, name, make) => {
		const ns = NS[prefix];
		for (const x of [d, ...ds]) { if (x.hasAttributeNS(ns, name)) x.removeAttributeNS(ns, name); for (const c of kids(x)) if (c.namespaceURI === ns && c.localName === name) x.removeChild(c); }
		const e = doc.createElementNS(ns, `${prefix}:${name}`); make(e); d.appendChild(e);
	};
	const list = (kind, values, lang) => (e) => { const l = doc.createElementNS(NS.rdf, 'rdf:' + kind); for (const v of values) { const li = doc.createElementNS(NS.rdf, 'rdf:li'); if (lang) li.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:lang', 'x-default'); li.appendChild(doc.createTextNode(v)); l.appendChild(li); } e.appendChild(l); };
	const text = (v) => (e) => e.appendChild(doc.createTextNode(v));
	const old = packet ? current(packet, dom) : { date: '', identifier: '', pdfa: 0 };
	const title = clean(want.title ?? ''), authors = (want.authors ?? []).map(clean).filter(Boolean), date = clean(want.date ?? ''), doi = clean(want.doi ?? '');
	const items = (name) => ds.flatMap(kids).filter((c) => c.namespaceURI === NS.dc && c.localName === name).flatMap((c) => [...c.getElementsByTagNameNS(NS.rdf, 'li')]);
	if (title) { // titles in other languages stay
		const all = items('title'), main = (all.find((l) => (l.getAttribute('xml:lang') || 'x-default') === 'x-default') ?? all[0])?.textContent.trim();
		const others = all.filter((l) => l.textContent.trim() !== main).map((l) => l.cloneNode(true)); // the old title under a language name goes too
		put('dc', 'title', (e) => { list('Alt', [title], true)(e); for (const o of others) e.firstChild.appendChild(o); });
	}
	// PDF/A-1 wants one entry that equals the author in the other place
	if (authors.length) put('dc', 'creator', list('Seq', old.pdfa === 1 ? [authors.join('; ')] : authors));
	if (date) { const more = items('date').slice(1).map((l) => l.textContent.trim()).filter((v) => v && v !== date); put('dc', 'date', list('Seq', [date, ...more])); }
	// PDF/A allows prism:doi only together with a description of it, so there the DOI goes only into dc:identifier, if that is free
	if (doi && !old.pdfa) put('prism', 'doi', text(doi));
	if (doi && (!old.identifier || /^doi:/i.test(old.identifier))) put('dc', 'identifier', text('doi:' + doi));
	put('xmp', 'MetadataDate', text(now.toISOString().slice(0, 19) + 'Z'));
	const s = new dom.XMLSerializer().serializeToString(doc.documentElement);
	return `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>\n${s}\n${(' '.repeat(99) + '\n').repeat(10)}<?xpacket end="w"?>`;
}
