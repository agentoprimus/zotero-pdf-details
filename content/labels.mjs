/* Labels that the system keeps beside a file's content (extended attributes): Finder tags and comments on the Mac, tags and ratings of some file managers on Linux.
   The plugin puts a new file in place of the old one, so they have to be carried over. IOUtils can't list them, hence the system's own functions. */

const LEAVE = /^(security\.|trusted\.|system\.(?!posix_acl_access$)|com\.apple\.(provenance|macl|lastuseddate))/; // belong to the system, which sets them itself
const MOST = 1 << 24;
let lib;

function open() {
	if (Zotero.isWin) return null;
	if (lib) return lib;
	const { ctypes } = ChromeUtils.importESModule('resource://gre/modules/ctypes.sys.mjs'), { char, size_t, ssize_t, int, uint32_t, uint8_t } = ctypes, abi = ctypes.default_abi, mac = Zotero.isMac;
	const c = ctypes.open(mac ? '/usr/lib/libSystem.B.dylib' : 'libc.so.6'), text = char.ptr, data = uint8_t.ptr;
	// On the Mac each function takes one or two more numbers, all 0 here
	const list = c.declare('listxattr', abi, ssize_t, text, char.ptr, size_t, ...(mac ? [int] : []));
	const get = c.declare('getxattr', abi, ssize_t, text, text, data, size_t, ...(mac ? [uint32_t, int] : []));
	const set = c.declare('setxattr', abi, int, text, text, data, size_t, ...(mac ? [uint32_t, int] : [int]));
	const drop = mac ? null : c.declare('removexattr', abi, int, text, text), zero = mac ? [0, 0] : [], gone = mac ? 93 : 61;
	// Somebody can change the labels between asking for the size and reading: then once more
	const twice = (f) => { for (let k = 0; ; k++) { const r = f(); if (r !== undefined) return r; if (k === 20) throw new Error('labels keep changing'); } };
	const RANGE = 34, fail = (what) => { const e = new Error(`${what} (${ctypes.errno})`); e.errno = ctypes.errno; throw e; };
	lib = {
		names: (path) => twice(() => {
			const n = Number(list(path, null, 0, ...(mac ? [0] : []))); if (n < 0) fail('labels cannot be listed'); if (!n) return [];
			const b = char.array(n + 1)(), got = Number(list(path, b, n, ...(mac ? [0] : []))); if (got < 0) return ctypes.errno === RANGE ? undefined : fail('labels cannot be listed');
			const bytes = new Uint8Array(got); for (let i = 0; i < got; i++) bytes[i] = b[i] & 255;
			return new TextDecoder().decode(bytes).split('\0').filter(Boolean);
		}),
		/** null: removed meanwhile */
		read: (path, name) => twice(() => {
			const n = Number(get(path, name, null, 0, ...zero)); if (n < 0) return ctypes.errno === gone ? null : fail('label cannot be read: ' + name); if (n > MOST) fail('label is too long: ' + name);
			const b = uint8_t.array(Math.max(1, n))(), got = Number(get(path, name, b, n, ...zero)); if (got < 0) return ctypes.errno === RANGE ? undefined : ctypes.errno === gone ? null : fail('label cannot be read: ' + name);
			return got === n ? { b, n } : undefined;
		}),
		write(path, name, { b, n }) { if (set(path, name, b, n, ...(mac ? [0, 0] : [0])) !== 0) fail('label cannot be written: ' + name); },
		drop(path, name) { drop?.(path, name); },
	};
	return lib;
}

const ACL = 'system.posix_acl_access', NONE = [45, 95, 102]; // "not supported" on the Mac and on Linux

/** Copies the labels of one file to another. Gives the names of those that could not be copied ("?" if that is not known); [] if all is well. */
export function copyLabels(from, to) {
	let l, names;
	try { l = open(); if (!l) return []; names = l.names(from).filter((n) => !LEAVE.test(n)); } catch (e) {
		if (NONE.includes(e.errno)) return []; // a disk without labels has none to lose
		Zotero.logError(e); return ['?'];
	}
	// A new file can get rights for others from its folder, which the old file did not have
	if (!names.includes(ACL)) l.drop(to, ACL);
	const lost = [];
	for (const n of names) try { const v = l.read(from, n); if (v) l.write(to, n, v); } catch (e) { Zotero.logError(e); lost.push(n); }
	return lost;
}
