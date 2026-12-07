// Read one pasted image file into an attachment, as composer.js readImage does: FileReader to a
// data URL, decode it, then keep it or re-encode it on a canvas. The decisions are resizePlan and
// attachmentOf (attachments.js); this file only touches the DOM. Rejects on a read or decode failure.
import { attachmentOf, resizePlan } from "./attachments.js";

/** @param {File} file @returns {Promise<string>} */
const readDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      resolve(typeof r.result === "string" ? r.result : "");
    };
    r.onerror = () => {
      reject(r.error ?? new Error("file read failed"));
    };
    r.readAsDataURL(file);
  });

/** @param {string} src @returns {Promise<HTMLImageElement>} */
const decode = (src) =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve(img);
    };
    img.onerror = () => {
      reject(new Error("image decode failed"));
    };
    img.src = src;
  });

/** @param {File} file @returns {Promise<import("./attachments.js").Attachment>} */
export async function readImage(file) {
  const dataUrl = await readDataUrl(file);
  const img = await decode(dataUrl);
  const plan = resizePlan({
    size: file.size,
    type: file.type,
    width: img.width,
    height: img.height,
  });
  if (plan.keep) return attachmentOf(file.type, dataUrl);
  const canvas = document.createElement("canvas");
  canvas.width = plan.width;
  canvas.height = plan.height;
  canvas.getContext("2d")?.drawImage(img, 0, 0, plan.width, plan.height);
  return attachmentOf(plan.type, canvas.toDataURL(plan.type, plan.quality));
}
