// The guard of one window: a PartGuard that shows a crash in the window's own frame, offers "Close",
// and forgets the error whenever the window closes, however it was closed (its Close, a backdrop click, its own code).
import { PartGuard } from "./PartGuard.jsx";
import { modals, useModalOpen } from "../core/modals.js";

/**
 * @param {{ name: import("../core/modals.js").ModalName, part: string,
 *   frame: (message: import("react").ReactNode) => import("react").ReactNode,
 *   children?: import("react").ReactNode }} props
 */
export function WindowGuard({ name, part, frame, children }) {
  const open = useModalOpen(name);
  return (
    <PartGuard
      part={part}
      frame={frame}
      resetOn={open}
      onClose={() => {
        modals.close(name);
      }}
    >
      {children}
    </PartGuard>
  );
}
