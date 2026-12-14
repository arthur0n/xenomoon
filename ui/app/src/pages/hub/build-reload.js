// The hub tab reloads itself after an install (#192): the first build id a hub view carries is the
// tab's own; a later, different one reloads the tab once. A view without an id changes nothing.
// After the reload the page starts again and its first id is the new one, so there is no loop.

/** @typedef {import("./hub-api.js").HubSnapshot} HubSnapshot */

/** The decision for one view: the id the tab now holds, and whether to reload.
 * @param {string | null} seen the first id this tab saw, null before any
 * @param {string | undefined} id the view's id
 * @returns {{ seen: string | null, reload: boolean }} */
export function nextBuild(seen, id) {
  if (!id) return { seen, reload: false };
  if (seen === null) return { seen: id, reload: false };
  return { seen, reload: id !== seen };
}

/** The hub client with a subscribe that reloads the tab once on a new build, before the page hears
 * the view. @template {{ subscribe: (l: (s: HubSnapshot) => void) => () => void }} Api
 * @param {Api} api @param {() => void} reload @returns {Api} */
export function withBuildReload(api, reload) {
  /** @type {string | null} */
  let seen = null;
  let reloaded = false;
  /** @param {HubSnapshot} snapshot */
  const check = (snapshot) => {
    if (reloaded) return;
    const next = nextBuild(seen, snapshot.buildId);
    seen = next.seen;
    if (!next.reload) return;
    reloaded = true;
    reload();
  };
  return {
    ...api,
    subscribe: (listener) =>
      api.subscribe((snapshot) => {
        check(snapshot);
        listener(snapshot);
      }),
  };
}
