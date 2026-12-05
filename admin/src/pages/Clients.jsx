import { api } from "../api.js";
import { useAction } from "../hooks.js";
import { activity, ago, changeText, clock } from "../format.mjs";
import { MixLabel, Button, Empty, Message, Panel, Table, Tag, confirmAction } from "../ui.jsx";

// What kind of client a device connected with, as it told the server. Older
// apps and browsers do not say, so they show as unknown.
const clientLabels = { web: "Browser mixer", ios: "iPhone app", android: "Android app", "app-web": "App in a browser" };
const clientLabel = type => clientLabels[type] || <span className="muted">Unknown</span>;

export function Clients({ status, access, reloadAccess }) {
  const { busy, message, run, setMessage } = useAction();
  const act = (request, success) => run(async () => { await request(); await reloadAccess(); }, success);
  const toggle = async event => {
    const box = event.currentTarget;
    const enabled = box.checked;
    if (enabled) {
      box.checked = false;
      if (!await confirmAction({ title: "Require a PIN?", text: "Everyone connected now will be disconnected until they enter the PIN.", confirm: "Require PIN" })) return;
      box.checked = true;
    }
    void act(() => api("/api/admin/access", { method: "PUT", body: { enabled } }), enabled ? "PIN required. Share it with your musicians." : "PIN no longer required.");
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(access.pin); setMessage({ text: "PIN copied.", error: false }); }
    catch { setMessage({ text: "Could not copy. The PIN is " + access.pin + ".", error: true }); }
  };
  const changePin = async () => {
    if (await confirmAction({ title: "Change the PIN?", text: "Every device will be signed out and will need the new PIN.", confirm: "Change PIN", danger: true })) void act(() => api("/api/admin/access/pin", { method: "POST" }), "PIN changed. Every device was signed out.");
  };
  const revokeAll = async () => {
    if (await confirmAction({ title: "Sign out all devices?", text: "They will need the PIN to reconnect.", confirm: "Sign out all", danger: true })) void act(() => api("/api/admin/access/revoke-all", { method: "POST" }), "All devices signed out.");
  };
  const remove = async (device, forget) => {
    const name = device.name || "this device";
    if (forget && !await confirmAction({ title: "Forget " + name + "?", text: "It will need the PIN again to connect.", confirm: "Forget", danger: true })) return;
    void act(() => api("/api/admin/access/devices/" + encodeURIComponent(device.id) + (forget ? "?forget=1" : ""), { method: "DELETE" }),
      forget ? "Forgot " + name + "." : "Signed out " + name + ". It will need the PIN to reconnect.");
  };
  if (!access) return <Panel title="Mobile access"><Empty>Loading…</Empty></Panel>;

  // Known devices, plus connections that did not identify a device.
  const sockets = status.clients;
  const rows = access.devices.map(device => ({ device, client: sockets.find(client => client.deviceId === device.id) }));
  for (const client of sockets) if (!client.deviceId) rows.push({ device: null, client });
  const mixOf = client => status.mixes.find(mix => mix.mix === client?.mix);
  const statusTag = row => row.client || row.device?.online ? <Tag tone="ok">Connected</Tag>
    : !access.enabled ? <Tag>Seen</Tag> : row.device.paired ? <Tag>Signed in</Tag> : <Tag tone="warn">Needs PIN</Tag>;
  const connected = rows.filter(row => row.client || row.device?.online).length;
  const log = activity(status, 30);
  return <>
    <Panel title="Mobile access" actions={access.enabled ? <Button kind="danger" disabled={busy} onClick={revokeAll}>Sign out all devices</Button> : null}>
      <div className="access">
        <label className="check grow">
          <input type="checkbox" checked={access.enabled} disabled={busy} onChange={toggle} />
          <span><span className="strong">Require a PIN to connect</span><br /><span className="muted small">Devices enter it once and stay signed in until you change it.</span></span>
        </label>
        {access.enabled ? <div className="pin-box">
          <span className="eyebrow">PIN</span>
          <output className="pin" aria-live="polite">{access.pin.slice(0, 3)} {access.pin.slice(3)}</output>
          <Button disabled={busy} onClick={copy}>Copy</Button>
          <Button disabled={busy} onClick={changePin}>Change PIN</Button>
        </div> : null}
      </div>
      {access.enabled && status && !status.adminPasswordEnabled
        ? <p className="hint warning-hint" role="note">Anyone on this network can open this dashboard and read the PIN. Set an admin password in <a href="#system">System</a> so only you can see it.</p>
        : null}
      <Message message={message} />
    </Panel>
    <Panel title="Devices" meta={rows.length + " known · " + connected + " connected"} flush>
      {rows.length ? <Table minWidth={980} rowKey={row => row.device?.id || "socket-" + row.client.id} rows={rows} columns={[
        { title: "Device", render: row => row.client?.username || row.device?.name || <span className="muted">Unnamed device</span> },
        { title: "Client", render: row => clientLabel(row.client?.client || row.device?.client) },
        { title: "Status", render: statusTag },
        { title: "Mix", render: row => mixOf(row.client) ? <MixLabel label={mixOf(row.client).label} colour={mixOf(row.client).colour} /> : <span className="muted">—</span> },
        { title: "Address", mono: true, render: row => (row.client?.address || row.device?.lastAddress || "—").replace(/^::ffff:/, "") },
        { title: "Device ID", mono: true, render: row => row.device ? row.device.id.slice(0, 8) : <span className="muted">none</span> },
        { title: "Last seen", mono: true, render: row => row.client ? "now" : ago(row.device.lastSeen) },
        { title: "", render: row => row.device ? <span className="actions">
          {row.device.paired ? <Button disabled={busy} aria-label={"Sign out " + (row.device.name || "this device")} onClick={() => remove(row.device, false)}>Sign out</Button> : null}
          <Button disabled={busy} aria-label={"Forget " + (row.device.name || "this device")} onClick={() => remove(row.device, true)}>Forget</Button>
        </span> : null },
      ]} /> : <Empty>No devices have connected yet.</Empty>}
      <p className="panel-note">Each device is recognised by an ID its app creates, so it stays the same when its IP address changes.</p>
    </Panel>
    <Panel title="Activity" flush>
      {log.length ? <Table rows={log} columns={[
        { title: "Time", mono: true, render: entry => clock(entry.at) },
        { title: "Device", render: entry => entry.name },
        { title: "Mix", render: entry => entry.mixLabel || "Mix " + entry.mix },
        { title: "Change", mono: true, render: entry => changeText(entry) },
      ]} /> : <Empty>No changes yet.</Empty>}
    </Panel>
  </>;
}
