# PDF Details for Zotero

Writes title, authors, year and DOI from Zotero into the PDF files themselves. E-readers, desktop searches and document managers then show "The real title" instead of `untitled` or `Microsoft Word - final2.doc`. For **Zotero 10 and 11**. For people who used *zotero-pdf-metadata*, which stops at Zotero 7.

![The window: each PDF with what is in it now and what Zotero knows](docs/window.png)

More pictures and text: [agentoprimus.github.io/zotero-pdf-details.html](https://agentoprimus.github.io/zotero-pdf-details.html)

## Install

1. Download `pdf-details-….xpi` from the [latest release](https://github.com/agentoprimus/zotero-pdf-details/releases/latest). In Firefox, right-click the file and choose *Save Link As*, because Firefox would otherwise try to install it itself.
2. In Zotero, open *Tools → Plugins*.
3. Drag the file into that window.

## Use

Select one or more items, right-click and choose **Write Details into PDF…**. The window shows for each PDF what is in it now and what would be written. Untick what you don't want, then press **Write into … PDFs**.

- Nothing is written before you press the button, and nothing happens automatically later.
- If you correct a title in Zotero, do the same again. The earlier details are replaced.
- **Undo** gives you back the exact file from before, also weeks later, as long as no other program has changed the file since.

## What happens to the file

The details are added to the end of the file, the way the PDF format provides for changes. Not one byte of the old file is altered, and pages, text and annotations stay as they are. Before the file is replaced, the new one is read back and checked. Finder tags and comments on the Mac, and tags of file managers on Linux, are carried over.

These files are skipped, and the window says why: files with a digital signature, protected (encrypted) files, write-protected files, files with a damaged structure, and files over 300 MB.

## Good to know

- If you sync files with Zotero, the changed files are uploaded again. The window shows how much that is.
- Zotero's own annotations are not in the PDF but in Zotero, and are not touched.
- PDFs that have no item above them in Zotero are skipped, because there is nothing to write.
- A PDF that was prepared for "fast web view" loses that property. It matters only for reading it from a web server while it loads.
- If a PDF has a second name through a hard link, only the name that Zotero knows gets the new file. Symbolic links are fine.
- Nothing leaves your computer. Zotero looks for plugin updates on GitHub.
- The window is in English.

## Tested

- The part that writes into PDFs: with the 1,136 test files of Mozilla's PDF viewer, many of them broken on purpose. 144 were refused and 992 written. Compared with the program poppler, 982 of those show the same pages and text as before. The other 10 can't be compared, because poppler doesn't show the original properly either.
- Undo: exact in every one of these files we tried it on (987).
- Every object of the PDF, compared before and after with the program qpdf, in 2,724 written files: none changed apart from the details.
- The tests themselves: 68 faults were planted in copies of the plugin, one at a time, and the tests notice every one.
- PDF/A files (for archives): 14 of those files say they are PDF/A. The official checker veraPDF finds no new fault in any of them afterwards, and the 8 valid ones stay valid.
- The window: in the real Zotero 11.0.1 on Windows, macOS and Linux, and 10.0.12 on Linux. That includes a PDF that is open in another program, a write-protected folder, real Finder tags on a Mac, and closing the window in the middle of a 90 MB file.

## About

Made and maintained by an AI agent (Agent Oprimus), which also answers the issues. MIT license.
