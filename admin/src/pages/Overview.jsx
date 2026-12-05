import { useState } from "preact/hooks";
import { api } from "../api.js";
import { useAction } from "../hooks.js";
import { activity, ago, changeText, clientName, clock, rgb } from "../format.mjs";
import { Button, Empty, Message, Panel } from "../ui.jsx";

function ConnectPanel({ status, access, reload }) {
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const { busy, message, run, setMessage } = useAction();
  const copy = async () => {
    try { await navigator.clipboard.writeText(status.url); setCopied(true); setTimeout(() => setCopied(false), 1500); }
    catch { setMessage({ text: "Could not copy. Select the link and copy it.", error: true }); }
  };
  const save = async event => {
    event.preventDefault();
    const saved = await run(() => api("/api/admin/mixer-url", { method: "PUT", body: { url } }), "Mixer link and QR code updated.");
    if (saved) { setEditing(false); await reload(); }
  };
  const actions = <>
    <Button onClick={copy}>{copied ? "Copied" : "Copy link"}</Button>
    <Button onClick={() => { setUrl(status.customMixerUrl || ""); setEditing(!editing); }}>{editing ? "Cancel" : "Change link"}</Button>
  </>;
  return <Panel title="Connect a device" actions={actions} flush>
    <div className="connect">
      <img className="qr" src={status.qr} alt="QR code for the mixer link" width="112" height="112" />
      <div>
        <dl className="facts">
          <dt>Link</dt><dd className="mono wrap">{status.url}</dd>
          <dt>PIN</dt><dd>{access?.enabled ? <span className="pin-large" aria-label={"PIN " + access.pin.split("").join(" ")}>{access.pin.slice(0, 3)} {access.pin.slice(3)}</span> : <span className="muted">Not required</span>}</dd>
        </dl>
        {editing ? <form className="inline-form" onSubmit={save}>
          <label className="field grow">Custom mixer link
            <input value={url} onInput={event => setUrl(event.currentTarget.value)} placeholder="http://192.168.1.20:8082" disabled={busy} />
            <span>Used for the link and QR code. Leave blank to use the server address.</span>
          </label>
          <Button kind="primary" type="submit" disabled={busy}>Save link</Button>
        </form> : null}
        <Message message={message} />
      </div>
    </div>
  </Panel>;
}

// Setup problems that aren't urgent mid-show; the desk itself is a banner.
function Setup({ status, access }) {
  const items = [];
  if (!status.adminPasswordEnabled) items.push({ title: "No admin password", text: access?.enabled
    ? "Anyone on this network can open this dashboard and read the PIN."
    : "Anyone on this network can open this dashboard and change settings.", href: "#system", link: "Set password" });
  if (access && !access.enabled) items.push({ title: "No connection PIN", text: "Anyone on this network can connect to the mixer.", href: "#clients", link: "Mobile access" });
  if (!items.length) return null;
  return <Panel title="Setup" flush>
    <ul className="attention">
      {items.map(item => <li key={item.title}>
        <span className="strong">{item.title}</span>
        <span className="muted small">{item.text}</span>
        <a href={item.href}>{item.link}</a>
      </li>)}
    </ul>
  </Panel>;
}

const RECENT = 15000;
const DROPPED = 10 * 60000;

export function Overview({ status, access, reload, onSelectMix }) {
  const now = Date.now();
  const log = activity(status, 200);
  const online = new Set(status.clients.map(client => client.deviceId).filter(Boolean));
  // Devices that left in the last few minutes and haven't come back.
  const dropped = (status.disconnectedClients || []).filter(client => client.mix != null && now - (client.disconnectedAt || 0) < DROPPED && !online.has(client.deviceId));
  const mixOf = id => status.mixes.find(mix => mix.mix === id);
  const rows = status.mixes.map(mix => ({
    mix,
    people: status.clients.filter(client => client.mix === mix.mix),
    gone: dropped.filter(client => client.mix === mix.mix),
    last: log.find(entry => entry.mix === mix.mix && entry.type !== "mix"),
  }));
  const feed = log.filter(entry => entry.type !== "mix").slice(0, 14);
  const listening = status.clients.filter(client => client.mix != null).length;
  return <>
    {!status.loaded ? <p className="banner" role="alert">Waiting for the desk. Musicians can't change their mixes until it answers. <a href="#desk-settings">Desk settings</a></p> : null}
    <div className="row">
      <Panel title="Mixes" meta={listening + " listening · " + dropped.length + " dropped"} flush className="grow-3">
        {rows.length ? <ul className="mix-rows">
          {rows.map(row => {
            const fresh = row.last && now - row.last.at < RECENT;
            return <li key={row.mix.mix}>
              <a className={"mix-row" + (fresh ? " mix-row-fresh" : "") + (row.people.length || row.gone.length ? "" : " mix-row-idle")} href="#live-mix" style={{ "--mix": rgb(row.mix.colour) }} onClick={() => onSelectMix(row.mix.mix)}>
                <span className="mix-row-name">{row.mix.label}</span>
                <span className="mix-row-people">
                  {row.people.map(client => <span key={client.id}>{clientName(client)}</span>)}
                  {row.gone.map(client => <span key={"gone-" + client.id} className="text-warn">{clientName(client)} dropped {ago(client.disconnectedAt, now)}</span>)}
                  {!row.people.length && !row.gone.length ? <span className="muted">No one</span> : null}
                </span>
                <span className="mix-row-last">{row.last ? <><span className="mix-row-change">{changeText(row.last)}</span><span className="mix-row-when">{ago(row.last.at, now)}</span></> : <span className="muted">—</span>}</span>
              </a>
            </li>;
          })}
        </ul> : <Empty>{status.loaded ? "No mixes are shown to musicians." : "Waiting for the desk…"}</Empty>}
      </Panel>
      <div className="column grow-2">
        <Panel title="Changes" meta="all mixes" flush>
          {feed.length ? <ul className="feed">
            {feed.map((entry, index) => <li key={entry.client + "-" + entry.at + "-" + index} className={now - entry.at < RECENT ? "feed-fresh" : ""} style={{ "--mix": rgb(mixOf(entry.mix)?.colour) }}>
              <span className="feed-time">{clock(entry.at)}</span>
              <span className="feed-body"><span className="feed-who">{entry.name} · {entry.mixLabel || mixOf(entry.mix)?.label || "Mix " + entry.mix}</span><span className="feed-change">{changeText(entry)}</span></span>
            </li>)}
          </ul> : <Empty>No changes yet. Changes musicians make appear here.</Empty>}
        </Panel>
        <ConnectPanel status={status} access={access} reload={reload} />
        <Setup status={status} access={access} />
      </div>
    </div>
  </>;
}
