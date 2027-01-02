/* global Zotero, IOUtils, PathUtils */
/* The window: one row per PDF with what is in it now and what Zotero knows. */
import { plan, originalLength } from './core.mjs';
import { copyLabels } from './labels.mjs';

const $ = (id) => document.getElementById(id), dom = { DOMParser, XMLSerializer };
const rows = []; let busy = false;
const MAX = 300_000_000, OURS = 5_000_000 /* room for what we add ourselves: a file just below the limit must not lose its Undo */, locks = (Zotero.PDFDetailsInUse ??= new Set()); // files that a window is writing now
let closing = false;
const el = (tag, text = '', cls = '') => { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; };
const size = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : n < 1e9 ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB` : `${(n / 1e9).toFixed(1)} GB`);

/** What Zotero knows about the item, as plain text. */
function details(item) {
	const type = (n) => all.filter((c) => c.creatorTypeID === n), all = item.getCreators(), primary = type(Zotero.CreatorTypes.getPrimaryIDForType(item.itemTypeID)), main = primary.length ? primary : type(Zotero.CreatorTypes.getID('editor'));
	const name = (c) => (c.fieldMode === 1 ? c.lastName : `${c.firstName} ${c.lastName}`).trim();
	// "2020-05-00 May 2020": year, month and day, with 00 for what is not known
	const date = /^(?!0000)\d{4}(-(?!00)\d\d(-(?!00)\d\d)?)?/.exec(item.getField('date', true, true))?.[0] ?? '', doi = item.getField('DOI') || /^DOI:\s*(\S+)/im.exec(item.getField('extra'))?.[1] || '';
	// The last "true": for a case or an e-mail the title has another name. Zotero keeps formatting in titles as tags.
	return { title: item.getField('title', false, true).replace(/<(i|b|sub|sup|sc)>([^]*?)<\/\1>/g, '$2').replace(/<(i|b|sub|sup|sc)>([^]*?)<\/\1>/g, '$2').replace(/<span (?:style|class)="[^"<>]*">([^]*?)<\/span>/g, '$1'), authors: main.map(name), date, doi: Zotero.Utilities.cleanDOI(doi) || '' };
}

async function files(items) {
	const found = new Map();
	for (const i of items) {
		const ids = i.isRegularItem() ? i.getAttachments() : i.isPDFAttachment() ? [i.id] : [];
		for (const a of await Zotero.Items.getAsync(ids)) if (a.isPDFAttachment() && !a.deleted) found.set(a.id, a);
	}
	return [...found.values()];
}

async function look(r) {
	r.plan = null; r.problem = ''; r.canUndo = false; r.before = null;
	try {
		if (!r.parent) throw new Error('This PDF has no item above it in Zotero.');
		if (!Zotero.Libraries.get(r.att.libraryID).filesEditable) throw new Error('You may not change files in this library.');
		r.path = await r.att.getFilePathAsync(); if (!r.path) throw new Error('The file is not on this computer.');
		const f = Zotero.File.pathToFile(r.path); f.normalize(); r.path = f.path; // where a link leads to
		if (!f.isWritable()) throw new Error('The file is write-protected.');
		const twin = rows.slice(0, rows.indexOf(r)).find((x) => x.path === r.path); if (twin) { r.path = ''; throw new Error('The same file is already in this list.'); }
		const st = await IOUtils.stat(r.path); if (st.size > MAX + OURS) throw new Error('The file is larger than 300 MB.');
		const b = await IOUtils.read(r.path); r.size = b.length; r.canUndo = await originalLength(b) >= 0; if (b.length > MAX && !r.canUndo) throw new Error('The file is larger than 300 MB.');
		r.want = details(r.parent); const p = await plan(b, r.want, dom); r.before = p.before; r.canUndo = p.undo >= 0; r.plan = { same: p.same }; // the bytes are made again when writing
	} catch (e) { r.problem = e.message || String(e); if (!e.code && !(e.constructor?.name === 'Error')) Zotero.logError(e); }
}

const pause = () => new Promise((r) => setTimeout(r));
/** Compares in pieces, so that Zotero does not stand still. */
async function equal(a, b) { if (a.length !== b.length) return false; for (let i = 0; i < a.length;) { const end = Math.min(a.length, i + (1 << 23)); for (; i < end; i++) if (a[i] !== b[i]) return false; await pause(); } return true; }

/** Puts new content in place of the file in one step; the old file stays until the new one is complete. Gives the system's labels that could not be kept. */
async function put(path, b, old) {
	const st = await IOUtils.stat(path); if (!(await equal(await IOUtils.read(path), old))) throw new Error('The file was changed meanwhile, please try again.');
	const tmp = PathUtils.join(PathUtils.parent(path), `pdf-details-${Zotero.Utilities.randomString(8)}.tmp`);
	try {
		const create = async () => Zotero.File.pathToFile(tmp).create(Ci.nsIFile.NORMAL_FILE_TYPE, 0o600); // nobody else may read it before it has the rights of the old one
		await create().then(() => IOUtils.write(tmp, b, { flush: true })).catch((e) => { Zotero.logError(e); throw new Error(/NO_DEVICE_SPACE|DISK_FULL/.test(e.message) ? 'The disk is full.' : 'Zotero may not write into the folder of this file.'); });
		if (!(await equal(await IOUtils.read(tmp), b))) throw new Error('The disk did not store the file correctly.');
		if (st.permissions !== undefined) await IOUtils.setPermissions(tmp, st.permissions, false).catch(() => {});
		const lost = copyLabels(path, tmp);
		const last = await IOUtils.stat(path); if (last.size !== st.size || last.lastModified !== st.lastModified) throw new Error('The file was changed meanwhile, please try again.');
		if (!Zotero.File.pathToFile(path).isWritable()) throw new Error('The file is write-protected.'); // since the preview; moving a file over it would not mind
		await IOUtils.move(tmp, path).catch((e) => { Zotero.logError(e); throw new Error('The file is in use by another program. Close it there and try again.'); });
		return lost;
	} finally { await IOUtils.remove(tmp, { ignoreAbsent: true }).catch(() => {}); }
}

async function change(r, undo) {
	if (locks.has(r.path)) throw new Error('Another window of this plugin is writing this file.');
	locks.add(r.path); let lost = [];
	try {
		const b = await IOUtils.read(r.path);
		if (undo) { const n = await originalLength(b); if (n < 0) throw new Error('There is nothing of ours to undo in this file.'); lost = await put(r.path, b.subarray(0, n), b); } else {
			const p = await plan(b, r.want, dom); if (!p.same) lost = await put(r.path, await p.add(), b);
		}
	} finally { locks.delete(r.path); }
	r.done = (undo ? 'Undone' : 'Written') + (lost.length ? ', but tags or comments of your file manager may be lost' : '');
	await Zotero.Sync.Storage.Local.checkForUpdatedFiles?.(r.att.libraryID, [r.att.id])?.catch((e) => Zotero.logError(e));
}

function paint(r) {
	const two = (d) => { const c = el('td'); c.append(el('div', d?.title || '–', 'title'), el('div', d ? [[d.authors].flat().join('; '), d.date, d.doi].filter(Boolean).join(' · ') : '', 'more')); return c; };
	const status = r.problem ? ['Skipped: ' + r.problem, 'bad'] : r.failed ? ['Not changed: ' + r.failed, 'bad'] : r.done ? [r.done, 'good'] : r.plan?.same ? ['Already in the PDF', 'good'] : r.canUndo ? ['Will be replaced', ''] : r.plan ? ['Ready', ''] : ['Reading…', ''];
	const c = el('td', '', 'check'); r.box ??= Object.assign(el('input'), { type: 'checkbox', checked: true }); r.box.setAttribute('aria-label', r.name); r.box.onchange = count; if (r.problem) r.box.checked = false; r.box.disabled = busy || !(r.canUndo || (r.plan && !r.plan.same)); c.append(r.box);
	r.row.replaceChildren(c, el('td', r.name, 'name'), two(r.before), two(r.want), el('td', status[0], 'status ' + status[1]));
}
const chosen = (f) => rows.filter((r) => r.box?.checked && !r.box.disabled && f(r)), writable = (r) => r.plan && !r.plan.same;
function count() {
	const w = chosen(writable), u = chosen((r) => r.canUndo), ready = rows.every((r) => r.plan || r.problem);
	$('write').disabled = busy || !ready || !w.length; $('undo').disabled = busy || !ready || !u.length;
	$('write').textContent = w.length ? `Write into ${w.length} PDF${w.length === 1 ? '' : 's'}` : 'Write into PDFs'; $('undo').textContent = u.length ? `Undo in ${u.length}` : 'Undo';
	const skipped = rows.filter((r) => r.problem).length, done = rows.filter((r) => r.done).length, failed = rows.filter((r) => r.failed).length;
	if (!busy && ready) $('count').textContent = !rows.length ? 'No PDF files in the selection.' : [`${rows.length} PDF${rows.length === 1 ? '' : 's'}`, done ? `${done} changed` : '', failed ? `${failed} not changed` : '', skipped ? `${skipped} skipped` : ''].filter(Boolean).join(', ') + '.';
	const sum = w.filter((r) => r.att.isStoredFileAttachment?.() ?? r.att.isImportedAttachment()).reduce((n, r) => n + r.size, 0), sync = rows.some((r) => Zotero.Sync.Storage.Local.getEnabledForLibrary(r.att.libraryID));
	$('sync').hidden = !(sync && sum); $('sync').textContent = `Zotero will upload the changed files again when it syncs: ${size(sum)}.`;
}

async function run(undo) {
	const list = chosen(undo ? (r) => r.canUndo : writable); busy = true; let n = 0;
	for (const r of rows) { r.done = r.failed = ''; paint(r); } count();
	for (const r of list) {
		if (closing) break;
		$('count').textContent = `${undo ? 'Undoing' : 'Writing'} ${++n} of ${list.length}…`;
		try { await change(r, undo); const d = r.done; await look(r); r.done = d; } catch (e) { r.failed = e.message || String(e); Zotero.logError(e); }
		paint(r);
	}
	busy = false; if (closing) { window.close(); return; }
	for (const r of rows) paint(r); count();
}
/** Closes the window, while writing only after the file it is working on. Zotero's side of the plugin calls this too. */
window.pdfDetailsClose = () => { if (!busy) { window.close(); return; } closing = true; $('count').textContent = 'Finishing this file, then closing…'; };
window.addEventListener('close', (e) => { if (busy) { e.preventDefault(); window.pdfDetailsClose(); } });

async function start() {
	const list = await files(window.arguments[0].items);
	for (const att of list) { const r = { att, parent: att.parentItem, name: att.attachmentFilename || att.getField('title'), row: el('tr') }; rows.push(r); $('rows').append(r.row); paint(r); }
	let n = 0; for (const r of rows) { $('count').textContent = `Reading ${++n} of ${rows.length}…`; await look(r); paint(r); }
	$('all').onchange = () => { for (const r of rows) if (!r.box.disabled) r.box.checked = $('all').checked; count(); };
	$('write').onclick = () => void run(false); $('undo').onclick = () => void run(true); count();
}
start().catch((e) => { Zotero.logError(e); $('count').textContent = 'Could not read the selection: ' + (e.message || e); });
