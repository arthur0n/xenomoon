// token-history.render.js — the two generated views of history.json: history.md and history.html.
// Pure: each renderer returns the text, the caller writes it.
// A record without `costMethod` summed every `total_cost_usd` (inflated): it is marked
// "inflated (summed)" and no dollar difference is shown against a row of the other method; the
// global $ carries the same mark when the record has no `globalCostMethod`. A record whose tokens leave
// the sub-agents out is marked "main only", and no hit-rate difference is shown against one that does not.

/** @typedef {import("./token-history.measure.js").History} History */
/** @typedef {import("./token-history.measure.js").RunRecord} RunRecord */
/** @typedef {import("./token-history.measure.js").Opportunity} Opportunity */

export const INFLATED = "inflated (summed)";

/** How many sessions of a dollar figure are estimates; empty for none.
 * @param {number | undefined} n @returns {string} */
const estimatedMark = (n) => (n ? ` (${n} estimated)` : "");
/** The mark after a record's dollar figures: empty for a record of the current method.
 * @param {RunRecord} r @returns {string} */
const costMark = (r) =>
  r.costMethod ? estimatedMark(r.covered.estimatedSessions?.length) : ` ${INFLATED}`;
/** The same mark for the global $: `recost` corrects only the covered figure.
 * @param {RunRecord} r @returns {string} */
const globalMark = (r) =>
  r.globalCostMethod ? estimatedMark(r.global.estimatedSessions) : ` ${INFLATED}`;
/** The mark after a record's token figures. @param {RunRecord} r @returns {string} */
const tokenMark = (r) => (r.method === "main-only" ? " main only" : "");

const esc = (/** @type {unknown} */ s) =>
  String(s).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c,
  );
const commas = (/** @type {number} */ n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** State of one opportunity, for the dashboard's colour + label.
 * @param {Opportunity} o @returns {{ k: string, label: string }} */
function oppState(o) {
  if (o.moved === true) return { k: "good", label: "confirmed — it moved" };
  if (o.moved === false) return { k: "bad", label: "landed — no move" };
  if (o.moved === "pending") return { k: "pending", label: "pending confirmation" };
  return { k: "todo", label: "filed — not applied" };
}

const HTML_STYLE = `
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin:0; font:14px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace; background:#0e1116; color:#d7dde5; }
  .wrap { max-width:1080px; margin:0 auto; padding:28px 20px 60px; }
  h1 { font-size:19px; margin:0 0 2px; color:#fff; }
  .meta { color:#8b96a5; font-size:12.5px; margin:0 0 18px; }
  .tiles { display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:10px; margin-bottom:24px; }
  .tile { background:#141922; border:1px solid #232c3b; border-radius:9px; padding:13px 15px; }
  .tile .v { font-size:22px; font-weight:700; color:#fff; }
  .tile .k { font-size:11px; text-transform:uppercase; letter-spacing:.05em; color:#8b96a5; margin-top:3px; }
  .tile .s { font-size:11px; color:#6b7686; margin-top:1px; }
  h2 { font-size:14px; border-bottom:1px solid #232c3b; padding-bottom:7px; margin:26px 0 12px; color:#eaf0f6; }
  table { width:100%; border-collapse:collapse; font-size:12.5px; }
  th, td { text-align:left; padding:7px 10px; border-bottom:1px solid #1c2531; }
  th { color:#8b96a5; font-weight:600; font-size:11px; text-transform:uppercase; letter-spacing:.04em; }
  td.n, th.n { text-align:right; font-variant-numeric:tabular-nums; }
  .d { font-size:10.5px; margin-left:3px; }
  .d.up { color:#4ade80; } .d.dn { color:#f87171; }
  .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(320px,1fr)); gap:10px; }
  .opp { background:#141922; border:1px solid #232c3b; border-left:3px solid #3a4658; border-radius:8px; padding:11px 13px; }
  .opp.s-pending { border-left-color:#ffb454; } .opp.s-todo { border-left-color:#4aa8e0; }
  .opp.s-good { border-left-color:#4ade80; } .opp.s-bad { border-left-color:#f87171; }
  .opp header { display:flex; align-items:center; gap:8px; margin-bottom:5px; }
  .opp code { font-weight:700; color:#fff; font-size:12.5px; }
  .opp .st { margin-left:auto; font-size:10.5px; text-transform:uppercase; letter-spacing:.04em; color:#aeb9c8; }
  .opp .m { margin:0; color:#93a0b1; font-size:11.5px; }
  .opp .r { margin:6px 0 0; color:#c2cbd6; font-size:12px; }
  .opp .delta { color:#4ade80; }
  .empty { color:#6b7686; }
  footer { margin-top:30px; color:#5f6a7a; font-size:11.5px; }`;

/** A ▲/▼ delta chip, green when the move is in the good direction.
 * @param {number|null} d @param {boolean} goodUp @returns {string} */
function deltaArrow(d, goodUp) {
  if (d === null || d === 0) return "";
  const up = d > 0;
  const mag = Math.abs(d) < 1 ? Math.abs(d).toFixed(3) : String(Math.abs(d));
  return `<span class="d ${up === goodUp ? "up" : "dn"}">${up ? "▲" : "▼"}${mag}</span>`;
}

/** @param {{ r: RunRecord, dHit: number|null, dTurn: number|null }} x @returns {string} */
function trendRowHtml({ r, dHit, dTurn }) {
  return `<tr>
    <td>${esc(r.date)}</td><td class="n">${r.sessions.length}</td>
    <td class="n">$${commas(Math.round(r.covered.cost))}${esc(costMark(r))}</td>
    <td class="n">${Math.round(r.covered.total / 1000)}k${tokenMark(r)}</td>
    <td class="n">${r.covered.hitRate}%</td>
    <td class="n">$${r.covered.costPerTurn} ${deltaArrow(dTurn, false)}</td>
    <td class="n">$${commas(Math.round(r.global.cost))}${esc(globalMark(r))}</td>
    <td class="n">${r.global.hitRate}% ${deltaArrow(dHit, true)}</td>
  </tr>`;
}

/** @param {{ filed: string, o: Opportunity }} x @returns {string} */
function oppCardHtml({ filed, o }) {
  const st = oppState(o);
  const delta =
    o.deltaTok != null
      ? `<span class="delta">Δ ${commas(o.deltaTok)} tok${o.deltaCost != null ? ` · $${o.deltaCost}` : ""}</span>`
      : "";
  return `<article class="opp s-${st.k}">
    <header><code>${esc(o.id)}</code><span class="st">${esc(st.label)}</span></header>
    <p class="m">filed ${esc(filed)} · est ${o.estSavingTok != null ? commas(o.estSavingTok) + " tok" : "—"} ${delta}</p>
    ${o.result ? `<p class="r">${esc(o.result)}</p>` : ""}
  </article>`;
}

/** history.html — self-contained visual dashboard.
 * @param {History} h @returns {string} */
export function renderHtml(h) {
  const recs = h.records;
  const latest = recs[recs.length - 1];
  const opps = recs.flatMap((rec) => rec.opportunities.map((o) => ({ filed: rec.date, o })));
  /** @type {Record<string, number>} */
  const order = { pending: 0, todo: 1, bad: 2, good: 3 };
  opps.sort((a, b) => (order[oppState(a.o).k] ?? 9) - (order[oppState(b.o).k] ?? 9));
  const tiles = latest
    ? [
        [
          "global spend",
          `$${commas(Math.round(latest.global.cost))}${globalMark(latest)}`,
          "all sessions, cumulative",
        ],
        ["cache hit", `${latest.global.hitRate}%`, "reads / (reads+writes)"],
        ["sessions", commas(latest.global.sessionCount), "logged"],
        ["latest $/turn", `$${latest.covered.costPerTurn}`, `${latest.date} run`],
      ]
    : [];
  const rows = recs.map((r, i) => {
    const p = recs[i - 1];
    // A dollar difference only between two records of the same cost method.
    const sameMethod = p !== undefined && p.costMethod === r.costMethod;
    return {
      r,
      dHit: p && p.method === r.method ? r.global.hitRate - p.global.hitRate : null,
      dTurn: p && sameMethod ? r.covered.costPerTurn - p.covered.costPerTurn : null,
    };
  });
  rows.reverse();
  const trendRows = rows.map(trendRowHtml).join("");
  const oppCards = opps.length
    ? opps.map(oppCardHtml).join("")
    : '<p class="empty">— no opportunities yet —</p>';
  const tileHtml = tiles
    .map(
      ([v, k, s]) =>
        `<div class="tile"><div class="v">${esc(k)}</div><div class="k">${esc(v)}</div><div class="s">${esc(s)}</div></div>`,
    )
    .join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Token history</title>
<style>${HTML_STYLE}</style></head>
<body><div class="wrap">
  <h1>Token history — spend trend</h1>
  <p class="meta">PERMANENT time-series · generated by <code>npm run token-history</code> · daily loop: <code>/token-audit</code> → <code>/token-audit-fix</code></p>
  <div class="tiles">${tileHtml}</div>
  <h2>Trend — newest first (each run covers different sessions; watch the NORMALISED cols)</h2>
  <table><thead><tr>
    <th>date</th><th class="n">#sess</th><th class="n">covered $</th><th class="n">tok</th><th class="n">hit%</th><th class="n">$/turn</th><th class="n">global $</th><th class="n">global hit%</th>
  </tr></thead><tbody>${trendRows}</tbody></table>
  <h2>Opportunities — pending &amp; todo first (did the fix move the metric?)</h2>
  <div class="grid">${oppCards}</div>
  <footer>${recs.length} run(s) · ${opps.length} opportunit${opps.length === 1 ? "y" : "ies"} · regenerate with <code>npm run token-history render</code></footer>
</div></body></html>`;
}

/** @param {History} h @returns {string} */
export function renderMd(h) {
  const md = [];
  md.push(
    "<!-- GENERATED from history.json by `npm run token-history` — DO NOT EDIT; edit via the CLI. -->",
  );
  md.push("");
  md.push("# Token history — spend trend");
  md.push("");
  md.push(
    "> PERMANENT append-only time-series, never pruned. " +
      "Each run covers different sessions, so raw covered cost is NOT the trend — the comparable " +
      "signals are the NORMALIZED columns (hitRate, $/turn) and the **global** snapshot line.",
  );
  md.push("");
  md.push("## Trend (newest first)");
  md.push("");
  md.push(
    "| date | #sess | covered $ | tok | hit% | $/sess | $/turn | global $ | global tok | global hit% |",
  );
  md.push("|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|");
  for (const rec of [...h.records].reverse()) {
    const c = rec.covered,
      g = rec.global;
    md.push(
      `| ${rec.date} | ${rec.sessions.length} | ${c.cost}${costMark(rec)} | ${(c.total / 1000).toFixed(0)}k${tokenMark(rec)} | ${c.hitRate} | ${c.costPerSession} | ${c.costPerTurn} | ${g.cost}${globalMark(rec)} | ${(g.total / 1000).toFixed(0)}k${tokenMark(rec)} | ${g.hitRate} |`,
    );
  }
  md.push("");
  md.push("## Opportunities (did the fix move the metric?)");
  md.push("");
  const opps = h.records.flatMap((rec) => rec.opportunities.map((o) => ({ date: rec.date, o })));
  if (!opps.length) {
    md.push("_none yet_");
  } else {
    md.push("| filed | id | est tok | landed | moved | Δtok | Δ$ | result |");
    md.push("|---|---|--:|:-:|:-:|--:|--:|---|");
    for (const { date, o } of opps) {
      const moved = o.moved === null ? "—" : String(o.moved);
      md.push(
        `| ${date} | ${o.id} | ${o.estSavingTok ?? "—"} | ${o.landed ? "✓" : "—"} | ${moved} | ${o.deltaTok ?? "—"} | ${o.deltaCost ?? "—"} | ${o.result ?? "—"} |`,
      );
    }
  }
  md.push("");
  return md.join("\n") + "\n";
}
