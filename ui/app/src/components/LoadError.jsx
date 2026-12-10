// A failed data load (a window's or pane's GET): one line with the failure text and "Try again",
// which runs the load again. Not the crash message of a page part (PartGuard.jsx): this one says
// the data did not arrive, the code still works. `busy`: the retry runs, the button is disabled.

/** @param {{ message: string, onRetry: () => void, busy?: boolean }} props */
export function LoadError({ message, onRetry, busy = false }) {
  return (
    <div className="load-error" role="alert">
      <span className="load-error-text">{message}</span>
      <button type="button" className="btn ghost" disabled={busy} onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}
