import { useState } from "preact/hooks";
import { useLiveLevels } from "../hooks.js";
import { activity, changeText, clientName, clock, dbText, levelNumber, panText, rgb, UNITY } from "../format.mjs";
import { MixLabel, Empty, Panel, Table, Tag } from "../ui.jsx";

// A segmented meter lit up to the send level, with a tick where 0 dB sits.
function Meter({ value, tall }) {
  return <span className={"meter" + (tall ? " meter-tall" : "")} style={{ "--level": (levelNumber(value) || 0) + "%", "--unity": UNITY * 100 + "%" }}>
    <span className="meter-track"></span><span className="meter-unity"></span>
  </span>;
}

export function LiveMix({ status, selectedMix, onSelect, reload }) {
  const read = useLiveLevels(status.mixLevels, true, reload);
  const [showAll, setShowAll] = useState(false);
  if (!status.mixes.length || !status.channels.length) return <Panel title="Send matrix"><Empty>{status.loaded ? "No mixes or channels are shown to musicians." : "Waiting for the desk…"}</Empty></Panel>;
  const selected = status.mixes.find(mix => mix.mix === selectedMix) || status.mixes[0];
  const levels = mix => status.mixLevels[mix.mix] || [];
  const people = mix => status.clients.filter(client => client.mix === mix.mix);
  const detail = levels(selected);
  const log = activity(status, 200).filter(entry => entry.mix === selected.mix).slice(0, 12);
  return <div className="row">
    <Panel title="Send matrix" flush className="grow-3" meta="dB">
      <div className="table-scroll">
        <table className="matrix" style={{ minWidth: 220 + status.mixes.length * 110 + "px" }}>
          <thead><tr>
            <th scope="col" className="sticky">Channel</th>
            {status.mixes.map(mix => <th scope="col" key={mix.mix} className={mix === selected ? "selected" : ""} style={{ "--mix": rgb(mix.colour) }}>
              <button type="button" className="matrix-aux" aria-pressed={mix === selected ? "true" : "false"} onClick={() => onSelect(mix.mix)}>
                <span>{mix.label}</span>
                <span className="muted small">{people(mix).map(clientName).join(", ") || "No one"}</span>
              </button>
            </th>)}
          </tr></thead>
          <tbody>{status.channels.map(channel => <tr key={channel.channel}>
            <th scope="row" className="sticky"><span className="number">{String(channel.channel).padStart(2, "0")}</span>{channel.label}</th>
            {status.mixes.map(mix => {
              const entry = levels(mix).find(item => item.channel === channel.channel);
              const value = entry ? read(mix.mix, entry, "level") : null;
              return <td key={mix.mix} className={mix === selected ? "selected" : ""} style={{ "--mix": rgb(mix.colour) }}>
                <span className="cell"><Meter value={value} /><span className={"cell-value" + (levelNumber(value) ? "" : " muted")}>{dbText(value)}</span></span>
              </td>;
            })}
          </tr>)}</tbody>
        </table>
      </div>
    </Panel>
    <div className="column grow-1">
      <Panel title="Selected mix" meta="live" flush className="selected-mix">
        <div className="selected-head">
          <MixLabel label={selected.label} colour={selected.colour} />
          <Tag>{selected.stereo ? "Stereo" : "Mono"}</Tag>
          <span className="muted small">{people(selected).map(clientName).join(", ") || "No one connected"}</span>
        </div>
        <ul className="strips" style={{ "--mix": rgb(selected.colour) }}>
          {(showAll ? detail : detail.slice(0, 8)).map(entry => <li key={entry.channel}>
            <span className="strip-main"><span className="strip-name">{entry.label}</span><Meter tall value={read(selected.mix, entry, "level")} /></span>
            <span className="mono strip-value">{dbText(read(selected.mix, entry, "level"))}</span>
            <span className="mono muted strip-pan">{selected.stereo ? panText(read(selected.mix, entry, "pan")) : ""}</span>
          </li>)}
        </ul>
        {detail.length > 8 ? <div className="panel-foot"><button type="button" className="button button-plain" onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : "Show all " + detail.length + " channels"}</button></div> : null}
      </Panel>
      <Panel title="Recent changes" flush>
        {log.length ? <Table minWidth={300} rows={log} columns={[
          { title: "Time", mono: true, render: entry => clock(entry.at) },
          { title: "Device", render: entry => entry.name },
          { title: "Change", mono: true, render: entry => changeText(entry) },
        ]} /> : <Empty>No changes on this mix yet.</Empty>}
      </Panel>
    </div>
  </div>;
}
