// The composer's attachments as one hook: pasted images, and files dropped on the chat box
// (images go the paste way; PDF and text files are read by file-read.js and checked by the shared
// rules, ui/lib/dropped-files.js, next to the files already kept and the room left in the chat).
// A refused file is one line under the chips: its name and why. A file dropped anywhere else on
// the page is ignored (the browser would open it in place of the page).
// Decision: a dropped file goes to the agent inside the chat message; no separate copy is written;
// the saved chat keeps the content like the rest of the message.
import { useEffect, useRef, useState } from "react";
import { MAX_FILES, WHY, faultOf, roomLeft, totalsOf } from "../../../../lib/dropped-files.js";
import { dropKind } from "./attachments.js";
import {
  addSlots,
  failSlot,
  readyFiles,
  removeSlot,
  resolveFileSlot,
  resolveSlot,
} from "./attachment-slots.js";
import { readImage } from "./image-read.js";
import { readDropped } from "./file-read.js";

/** @typedef {import("./attachment-slots.js").Slot} Slot */
/** @typedef {import("../../../../lib/dropped-files.js").Refusal} Refusal */
/** @typedef {import("../../core/store.js").AppStore} AppStore */
/** @typedef {import("react").DragEvent<HTMLElement>} DragEv */

/** Whether a drag carries files. @param {DataTransfer | null} dt @returns {boolean} */
export const carriesFiles = (dt) => Boolean(dt && Array.from(dt.types).includes("Files"));

/** Sort dropped files by what they are taken as; the others are refused by name.
 * @param {readonly File[]} files
 * @returns {{ images: File[], docs: { file: File, kind: "pdf" | "text" }[], refused: Refusal[] }} */
export function sortDropped(files) {
  /** @type {File[]} */
  const images = [];
  /** @type {{ file: File, kind: "pdf" | "text" }[]} */
  const docs = [];
  /** @type {Refusal[]} */
  const refused = [];
  for (const file of files) {
    const kind = dropKind(file);
    if (kind === "image") images.push(file);
    else if (kind) docs.push({ file, kind });
    else refused.push({ name: file.name, why: WHY.type });
  }
  return { images, docs, refused };
}

/** A drag event on the page outside the chat box: a file drop there does nothing.
 * @param {DragEvent} e */
function ignoreFileDrop(e) {
  if (!e.defaultPrevented && carriesFiles(e.dataTransfer)) e.preventDefault();
}

/** @param {AppStore} store */
export function useComposerFiles(store) {
  const [slots, setSlots] = useState(/** @type {readonly Slot[]} */ ([]));
  // The list as last changed, read by reads that finish later (no stale closure, no lost update).
  const now = useRef(/** @type {readonly Slot[]} */ ([]));
  const [refused, setRefused] = useState(/** @type {readonly Refusal[]} */ ([]));
  const [over, setOver] = useState(false);
  const nextId = useRef(0);
  // The ids of the slots that hold a dropped PDF or text file (counted against MAX_FILES).
  const docIds = useRef(/** @type {Set<number>} */ (new Set()));
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    window.addEventListener("dragover", ignoreFileDrop);
    window.addEventListener("drop", ignoreFileDrop);
    return () => {
      alive.current = false;
      window.removeEventListener("dragover", ignoreFileDrop);
      window.removeEventListener("drop", ignoreFileDrop);
    };
  }, []);

  /** @param {(list: readonly Slot[]) => readonly Slot[]} fn */
  const change = (fn) => {
    if (!alive.current) return;
    now.current = fn(now.current);
    setSlots(now.current);
  };
  /** @param {readonly Refusal[]} list */
  const refuse = (list) => {
    if (list.length && alive.current) setRefused((r) => [...r, ...list]);
  };
  /** One reading slot per item; returns the ids. @param {number} n @returns {number[]} */
  const open = (n) => {
    const ids = Array.from({ length: n }, () => ++nextId.current);
    change((list) => addSlots(list, ids));
    return ids;
  };

  /** @param {readonly File[]} files @param {boolean} dropped - a dropped image the browser cannot
   *   open is refused with a line; a pasted one is dropped silently, as before */
  const addImages = (files, dropped) => {
    const ids = open(files.length);
    files.forEach((file, i) => {
      const id = /** @type {number} */ (ids[i]);
      void readImage(file).then(
        (att) => {
          change((list) => resolveSlot(list, id, att));
        },
        () => {
          change((list) => failSlot(list, id));
          if (dropped) refuse([{ name: file.name, why: WHY.image }]);
        },
      );
    });
  };

  /** @param {readonly { file: File, kind: "pdf" | "text" }[]} all - past MAX_FILES dropped files
   *   in the box, each further one is refused with a line */
  const addDocs = (all) => {
    const held = now.current.filter((s) => docIds.current.has(s.id)).length;
    const docs = all.slice(0, Math.max(0, MAX_FILES - held));
    refuse(all.slice(docs.length).map(({ file }) => ({ name: file.name, why: WHY.count })));
    const ids = open(docs.length);
    ids.forEach((id) => docIds.current.add(id));
    docs.forEach(({ file, kind }, i) => {
      const id = /** @type {number} */ (ids[i]);
      void readDropped(file, kind).then(
        (read) => {
          if (!now.current.some((s) => s.id === id)) return;
          const { contextTokens, contextMax } = store.getState().session;
          const kept = totalsOf(readyFiles(now.current));
          const why = faultOf(kept, read, roomLeft(contextTokens, contextMax));
          change((list) => (why ? failSlot(list, id) : resolveFileSlot(list, id, read)));
          if (why) refuse([{ name: read.name, why }]);
        },
        () => {
          change((list) => failSlot(list, id));
          refuse([{ name: file.name, why: "could not be read" }]);
        },
      );
    });
  };

  /** @param {import("react").ClipboardEvent<HTMLTextAreaElement>} e @param {File[]} files */
  const onPasteImages = (e, files) => {
    if (!files.length) return;
    e.preventDefault();
    addImages(files, false);
  };

  const dropProps = {
    /** @param {DragEv} e */
    onDragOver: (e) => {
      if (!carriesFiles(e.dataTransfer)) return;
      e.preventDefault();
      setOver(true);
    },
    /** @param {DragEv} e */
    onDragLeave: (e) => {
      const to = /** @type {Node | null} */ (e.relatedTarget);
      if (!to || !e.currentTarget.contains(to)) setOver(false);
    },
    /** @param {DragEv} e */
    onDrop: (e) => {
      if (!carriesFiles(e.dataTransfer)) return;
      e.preventDefault();
      setOver(false);
      setRefused([]);
      const { images, docs, refused: bad } = sortDropped(Array.from(e.dataTransfer.files));
      refuse(bad);
      if (images.length) addImages(images, true);
      if (docs.length) addDocs(docs);
    },
  };

  return {
    slots,
    refused,
    over,
    dropProps,
    onPasteImages,
    /** @param {number} id */
    remove: (id) => {
      change((list) => removeSlot(list, id));
    },
    /** After a send: no slots, no refused lines. */
    clear: () => {
      change(() => []);
      setRefused([]);
    },
  };
}
