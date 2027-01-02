// What the owner gains and loses by a pick (#350): two short lines, "Upside: ..." and "Downside: ...",
// the one piece every card draws them with. With neither text it draws nothing, so a card from
// before the two texts looks as it did.

/** @param {{ upside?: string, downside?: string }} props */
export default function OptionTradeOff({ upside, downside }) {
  if (!upside && !downside) return null;
  return (
    <div className="option-trade-off">
      {upside ? <div className="option-upside">{`Upside: ${upside}`}</div> : null}
      {downside ? <div className="option-downside">{`Downside: ${downside}`}</div> : null}
    </div>
  );
}
