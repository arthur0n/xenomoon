// Guard for one part of a page (a React error boundary). When a child throws while rendering, the
// guard shows a short message that names the part, with "Try again" and "Reload page", so the rest
// of the page keeps working. With no crash it renders its children as they are and adds no element.
// `page`: centred form; `as`/`className`: the part's own element and cell (an `li`, the panel's
// `aside`); `frame`: a frame around it; `onClose`: a "Close" button; `resetOn`: a change forgets the error.
import { Component } from "react";

/**
 * @typedef {object} PartGuardProps
 * @property {string} part - the part's name in plain words, e.g. "task list" → "The task list stopped working."
 * @property {boolean} [page] - the guard wraps a whole page: show the message centred on the page
 * @property {() => void} [reload] - what "Reload page" calls; default: reload the browser page
 * @property {"div" | "li" | "aside" | "header" | "main"} [as] - the message's element; default "div"
 * @property {string} [className] - more classes on the message element, e.g. the part's own class
 * @property {(message: import("react").ReactNode) => import("react").ReactNode} [frame] - wraps
 *   the message, e.g. in the crashed window's own frame so it shows where the window was
 * @property {() => void} [onClose] - shows "Close", which calls this (e.g. close the crashed
 *   window) and forgets the error, so the part is built again the next time it shows
 * @property {unknown} [resetOn] - when this value changes, the guard forgets the error (e.g. a
 *   window's open flag: closed any way, the window is built again the next time it opens)
 * @property {import("react").ReactNode} [children]
 */
/** @typedef {{ failed: boolean, message: string }} PartGuardState */

/** The default of the `reload` prop. */
function reloadPage() {
  window.location.reload();
}

/** @extends {Component<PartGuardProps, PartGuardState>} */
export class PartGuard extends Component {
  /** @param {PartGuardProps} props */
  constructor(props) {
    super(props);
    /** @type {PartGuardState} */
    this.state = { failed: false, message: "" };
  }

  /**
   * @param {unknown} error
   * @returns {PartGuardState}
   */
  static getDerivedStateFromError(error) {
    return { failed: true, message: error instanceof Error ? error.message : String(error) };
  }

  /**
   * @param {unknown} error
   * @param {import("react").ErrorInfo} info
   */
  componentDidCatch(error, info) {
    console.error(`The ${this.props.part} stopped working:`, error, info.componentStack);
  }

  /** A new `resetOn` value forgets the error. @param {PartGuardProps} prev */
  componentDidUpdate(prev) {
    if (this.state.failed && !Object.is(prev.resetOn, this.props.resetOn)) this.retry();
  }

  /** Forget the error and build the children again. */
  retry = () => {
    this.setState({ failed: false, message: "" });
  };

  /** Close the part (onClose), then forget the error: the window is closed, so nothing rebuilds now. */
  close = () => {
    this.props.onClose?.();
    this.retry();
  };

  render() {
    if (!this.state.failed) return this.props.children;
    const { part, page = false, reload = reloadPage, as: Tag = "div", className } = this.props;
    const { frame, onClose } = this.props;
    const classes = ["part-guard", page ? "part-guard-page" : "", className ?? ""];
    const message = (
      <Tag className={classes.filter(Boolean).join(" ")} role="alert">
        <p className="part-guard-title">The {part} stopped working.</p>
        <p className="part-guard-error">{this.state.message}</p>
        <div className="part-guard-actions">
          <button type="button" className="btn primary" onClick={this.retry}>
            Try again
          </button>
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              reload();
            }}
          >
            Reload page
          </button>
          {onClose && (
            <button type="button" className="btn ghost" onClick={this.close}>
              Close
            </button>
          )}
        </div>
      </Tag>
    );
    return frame ? frame(message) : message;
  }
}
