// What a recent-sessions row shows (#313): its name, "Naming…" while the first name is being made,
// "No name yet" when there is none; and its time as "Today · 14:05", "Yesterday · 09:30" or
// "2 Jan · 09:30". Pure.

/** @typedef {import("../../../../lib/types.js").RecentSession} RecentSession */

/** @param {RecentSession} s @returns {string} */
export function rowName(s) {
  if (s.title) return s.title;
  return s.naming ? "Naming…" : "No name yet";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The row's time. `when` is the server's local "YYYY-MM-DDTHH:MM"; another form is shown as it is.
 * @param {string} when @param {Date} [now] @returns {string} */
export function whenText(when, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})$/.exec(when);
  if (!m) return when;
  const [, y, mo, d, time] = m;
  const day = new Date(Number(y), Number(mo) - 1, Number(d));
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((today.getTime() - day.getTime()) / 86_400_000);
  if (days === 0) return `Today · ${time}`;
  if (days === 1) return `Yesterday · ${time}`;
  return `${Number(d)} ${MONTHS[Number(mo) - 1] ?? mo} · ${time}`;
}
