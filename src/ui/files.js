/* ---------------------------------------------------------------
   files.js — what the user hands Assist: picked, dropped or pasted.
   PDFs and images go to the model as they are; text files are read
   as text and quoted to it as material. One place for the limits, so
   every way in (the composer, an answer to a question, the guided
   start) accepts and refuses the same things.
   --------------------------------------------------------------- */
import { el } from '../util.js';
import { toast } from './shell.js';
import { ATTACHMENT_TYPES } from '../ai/engine.js';

export const MAX_FILE = 10 * 1024 * 1024;
const TEXT_TYPES = ['text/plain', 'text/markdown', 'text/csv'];
const ACCEPT = [...ATTACHMENT_TYPES, ...TEXT_TYPES, '.md', '.txt', '.csv'].join(',');

const base64 = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1] || '');
  r.onerror = () => reject(r.error);
  r.readAsDataURL(file);
});

/** Files as Assist sends them: `{name, text}` for text, `{name, mimeType, data}` for the rest. What can't go is said in a
    toast and left out. */
export async function readFiles(list) {
  const out = [];
  for (const file of [...(list || [])]) {
    if (file.size > MAX_FILE) { toast(`${file.name} is over 10 MB`); continue; }
    const isText = TEXT_TYPES.includes(file.type) || /\.(md|txt|csv)$/i.test(file.name);
    if (!isText && !ATTACHMENT_TYPES.includes(file.type)) { toast(`${file.name}: PDFs, images and text files only`); continue; }
    out.push(isText ? { name: file.name, text: await file.text() } : { name: file.name, mimeType: file.type, data: await base64(file) });
  }
  return out;
}

/** Opens the file chooser; `onFiles` gets what was read. */
export function pickFiles(onFiles) {
  const picker = el('input', { type: 'file', accept: ACCEPT, multiple: true, hidden: true });
  picker.addEventListener('change', async () => { const got = await readFiles(picker.files); picker.remove(); if (got.length) onFiles(got); });
  picker.addEventListener('cancel', () => picker.remove());
  document.body.append(picker);
  picker.click();
}

/** Files on the clipboard (a screenshot, a copied PDF), for a paste handler. */
export const pastedFiles = (e) => [...(e.clipboardData?.files || [])];

/** Whether a drag carries files, rather than text, a link or a task being moved. */
export const carriesFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');

/**
 * Makes `node` take files dropped on it, with `.dropping` on it while files are held over it. `target(e)` says which
 * element under the pointer the drop would go to, marked `.drop-on` (nothing marked: the node itself); `onFiles(files,
 * target)` gets what was read. Anything but files is left alone, so moving a task over it does nothing.
 */
export function acceptDrops(node, { target = () => null, onFiles }) {
  let depth = 0, marked = null;
  const mark = (t) => { if (marked === t) return; marked?.classList.remove('drop-on'); marked = t; t?.classList.add('drop-on'); };
  const end = () => { depth = 0; node.classList.remove('dropping'); mark(null); };
  // enter and leave fire for every child crossed, so it is a count, not a flag
  node.addEventListener('dragenter', (e) => { if (!carriesFiles(e)) return; e.preventDefault(); depth++; node.classList.add('dropping'); });
  node.addEventListener('dragover', (e) => {
    if (!carriesFiles(e)) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
    node.classList.add('dropping'); mark(target(e));
  });
  node.addEventListener('dragleave', (e) => { if (carriesFiles(e) && --depth <= 0) end(); });
  node.addEventListener('drop', async (e) => {
    if (!carriesFiles(e)) return;
    e.preventDefault(); e.stopPropagation();
    const t = target(e);
    end();
    const got = await readFiles(e.dataTransfer.files);
    if (got.length) onFiles(got, t);
  });
}
