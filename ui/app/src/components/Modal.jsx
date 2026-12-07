// The shared window frame: div.modal-overlay#<id> > div.modal > div.modal-head + children, portalled
// to body (.topbar is a stacking context). Rendered only while open, so content and local state
// start fresh on each open. A click whose target is the backdrop itself closes it.
import { createPortal } from "react-dom";
import { modals, useModalOpen } from "../core/modals.js";

/**
 * @param {{ name: import("../core/modals.js").ModalName, id: string, head: string,
 *   children?: import("react").ReactNode }} props
 */
export function Modal({ name, id, head, children }) {
  const open = useModalOpen(name);
  if (!open) return null;
  /** @param {import("react").MouseEvent<HTMLDivElement>} e */
  const onClick = (e) => {
    if (e.target === e.currentTarget) modals.close(name);
  };
  return createPortal(
    <div className="modal-overlay" id={id} onClick={onClick}>
      <div className="modal">
        <div className="modal-head">{head}</div>
        {children}
      </div>
    </div>,
    document.body,
  );
}
