/* PDF Details for Zotero. MIT license. Only registers the menu items; the work is done in content/. */
var chromeHandle, menus = [];

function install() {}
function uninstall() {}

async function startup({ id, rootURI }) {
	chromeHandle = Cc['@mozilla.org/addons/addon-manager-startup;1'].getService(Ci.amIAddonManagerStartup)
		.registerChrome(Services.io.newURI(rootURI + 'manifest.json'), [['content', 'pdf-details', 'content/']]);
	for (const win of Zotero.getMainWindows()) onMainWindowLoad({ window: win });
	const open = (_event, context) => {
		const win = Zotero.getMainWindow();
		win?.openDialog('chrome://pdf-details/content/window.xhtml', '', 'chrome,centerscreen,resizable,dialog=no,width=980,height=640', { items: context?.items ?? win.ZoteroPane.getSelectedItems() });
	};
	menus.push(Zotero.MenuManager.registerMenu({
		menuID: 'pdf-details-items', pluginID: id, target: 'main/library/item',
		menus: [{ menuType: 'menuitem', l10nID: 'pdf-details-menu', icon: 'chrome://pdf-details/content/icon.svg', onCommand: open,
			onShowing: (_event, context) => context.setVisible((context.items ?? []).some((i) => i.isRegularItem() || i.isPDFAttachment())) }],
	}));
}

function onMainWindowLoad({ window }) {
	window.MozXULElement.insertFTLIfNeeded('pdf-details.ftl');
}

function onMainWindowUnload({ window }) {
	window.document.querySelector('[href="pdf-details.ftl"]')?.remove();
}

function shutdown(_data, reason) {
	if (reason === APP_SHUTDOWN) return;
	for (const m of menus) if (m) Zotero.MenuManager.unregisterMenu(m);
	menus = [];
	for (const win of Services.wm.getEnumerator('pdf-details')) (win.pdfDetailsClose ?? win.close).call(win); // not in the middle of a file
	for (const win of Zotero.getMainWindows()) onMainWindowUnload({ window: win });
	chromeHandle?.destruct();
	chromeHandle = null;
}
