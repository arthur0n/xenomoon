// The shared window frame: div.modal-overlay#<id> > div.modal > div.modal-head + children, portalled
// to body (.topbar is a stacking context). Rendered only while open, so content and local state
// start fresh on each open. A click whose target is the backdrop itself closes it; so does Escape
// while it is the window on top. Focus moves in on open and back on close (window-keys.js).
// `className` adds classes to div.modal (e.g. a wider window).
import { useRef } from "react";
import { createPortal } from "react-dom";
import { modals, useModalOpen } from "../core/modals.js";
import { useEscapeClose, useFocusIn } from "./window-keys.js";

/**
 * @typedef {{ name: import("../core/modals.js").ModalName, id: string, head: string,
 *   className?: string, children?: import("react").ReactNode }} ModalProps
 */

/** The open window: mounted only while open, so its keys and focus follow each open. @param {ModalProps} props */
function OpenModal({ name, id, head, className, children }) {
  /** @type {import("react").RefObject<HTMLDivElement | null>} */
  const frame = useRef(null);
  useEscapeClose(name);
  useFocusIn(name, frame);
  /** @param {import("react").MouseEvent<HTMLDivElement>} e */
  const onClick = (e) => {
    if (e.target === e.currentTarget) modals.close(name);
  };
  return createPortal(
    <div className="modal-overlay" id={id} onClick={onClick}>
      <div className={className ? `modal ${className}` : "modal"} ref={frame} tabIndex={-1}>
        <div className="modal-head">{head}</div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** @param {ModalProps} props */
export function Modal(props) {
  const open = useModalOpen(props.name);
  return open ? <OpenModal {...props} /> : null;
}
