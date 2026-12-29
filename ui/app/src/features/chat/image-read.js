// Read one pasted or dropped image file into an attachment: FileReader to a data URL, decode it,
// then keep it or re-encode it as JPEG on a white canvas (a BMP or SVG always). The decisions are
// resizePlan and attachmentOf (attachments.js); this file only touches the DOM. Rejects on a read
// or decode failure (an image the browser cannot open, e.g. HEIC).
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
  drawOnWhite(canvas.getContext("2d"), img, plan);
  return attachmentOf(plan.type, canvas.toDataURL(plan.type, plan.quality));
}

/** Draw the image on a white ground first: a JPEG has no transparency, and a clear pixel would
 * turn black. @param {Pick<CanvasRenderingContext2D, "fillStyle" | "fillRect" | "drawImage"> | null} ctx
 * @param {CanvasImageSource} img @param {{ width: number, height: number }} size */
export function drawOnWhite(ctx, img, { width, height }) {
  if (!ctx) return;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
}
