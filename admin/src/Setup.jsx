import { useEffect, useState } from "preact/hooks";
import { api } from "./api.js";
import { useAction } from "./hooks.js";
import { Button, Message, confirmAction } from "./ui.jsx";

// First-time setup, shown instead of the dashboard on a new install until it is
// finished or skipped. Each step saves as it goes, so leaving part-way through
// keeps what was done; setup opens again until it is finished or skipped.
const steps = [["desk", "Desk"], ["password", "Admin password"], ["musicians", "Musicians"], ["ready", "Ready"]];
const STEP_KEY = "adminSetupStep";
const validPort = value => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 65535;

function Field({ label, hint, className = "", ...props }) {
  return <label className={"field " + className}>{label}<input {...props} />{hint ? <span>{hint}</span> : null}</label>;
}

function DeskStep({ status, next }) {
  const [desks, setDesks] = useState(null);
  const [form, setForm] = useState(null);
  const [saved, setSaved] = useState(false);
  const { busy, message, run, setMessage } = useAction();
  useEffect(() => {
    void run(async () => {
      const [list, config] = await Promise.all([api("/api/admin/desks"), api("/config")]);
      const type = list.some(desk => desk.id === config.desk.type) ? config.desk.type : list[0].id;
      const desk = list.find(entry => entry.id === type);
      setDesks(list);
      setForm({
        deskType: type, deskIp: config.desk.ip || "", serverName: config.server.name || "",
        deskPort: String(config.desk.ip ? config.desk.port : desk.defaultPorts.desk),
        oscPort: String(config.desk.ip ? config.osc.port : desk.defaultPorts.receive),
        midiChannel: String(config.desk.midiChannel || 1), serverPort: String(config.server.port),
      });
      setSaved(Boolean(config.desk.ip));
    });
  }, []);
  if (!form) return <div className="setup-body"><p className="muted">{message.text || "Loading…"}</p></div>;
  const desk = desks.find(entry => entry.id === form.deskType);
  const set = patch => { setForm(current => ({ ...current, ...patch })); setSaved(false); };
  const chooseDesk = id => { const chosen = desks.find(entry => entry.id === id); set({ deskType: id, deskPort: String(chosen.defaultPorts.desk), oscPort: String(chosen.defaultPorts.receive) }); };
  const connect = async event => {
    event.preventDefault();
    if (desk.fields.address && !form.deskIp.trim()) { setMessage({ text: "Enter the desk's IP address.", error: true }); return; }
    if (![...(desk.fields.deskPort ? [form.deskPort] : []), ...(desk.fields.receivePort ? [form.oscPort] : [])].every(validPort)) {
      setMessage({ text: "Ports are numbers between 1 and 65535.", error: true }); return;
    }
    const done = await run(async () => {
      // The desk settings route, without the mix and channel lists, which keep their saved values.
      const body = new URLSearchParams({
        server_name: form.serverName.trim(), server_port: form.serverPort, osc_port: form.oscPort,
        desk_type: form.deskType, desk_ip: form.deskIp.trim(), desk_port: form.deskPort, desk_midi_channel: form.midiChannel,
      });
      const response = await fetch("/admin", { method: "POST", cache: "no-store", body });
      if (response.status === 401) { window.location.replace("/admin-login.html"); throw new Error("Enter the admin password to continue."); }
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not save the desk settings. Try again.");
      return true;
    }, "");
    if (done) setSaved(true);
  };
  const where = desk.fields.address ? form.deskIp.trim() : "";
  return <form className="setup-body" onSubmit={connect}>
    <h2>Connect to your desk</h2>
    <p className="muted">EarsMixer reads the channels and mixes from the desk and sends the musicians' changes back to it.</p>
    <label className="field">Desk
      <select value={form.deskType} onChange={event => chooseDesk(event.currentTarget.value)} disabled={busy}>
        {desks.map(entry => <option key={entry.id} value={entry.id}>{entry.label}{entry.beta ? " (Beta)" : ""}</option>)}
      </select>
      {desk.setupHint ? <span>{desk.setupHint}</span> : null}
      {desk.beta ? <span>Beta: this desk hasn't been tested on real hardware yet.</span> : null}
    </label>
    <div className="field-row">
      {desk.fields.address ? <Field label="Desk IP address" className="grow" value={form.deskIp} inputMode="decimal" autoComplete="off" placeholder="192.168.1.50"
        onInput={event => set({ deskIp: event.currentTarget.value })} disabled={busy} /> : null}
      {desk.fields.deskPort ? <Field label="Desk receive port" className="port" value={form.deskPort} inputMode="numeric" onInput={event => set({ deskPort: event.currentTarget.value })} disabled={busy} /> : null}
      {desk.fields.receivePort ? <Field label="OSC receive port" className="port" value={form.oscPort} inputMode="numeric" onInput={event => set({ oscPort: event.currentTarget.value })} disabled={busy} /> : null}
      {desk.fields.midiChannel ? <Field label="MIDI channel" className="port" value={form.midiChannel} inputMode="numeric" onInput={event => set({ midiChannel: event.currentTarget.value })} disabled={busy} /> : null}
    </div>
    <Field label="Server name (optional)" value={form.serverName} maxLength={63} placeholder="Computer name" onInput={event => set({ serverName: event.currentTarget.value })} disabled={busy}
      hint="What the EarsMixer app calls this server when it finds it, such as Stage Left." />
    {saved ? <p className={"setup-state" + (status.loaded ? "" : " text-warn")} role="status">
      {status.loaded
        ? "Connected. The desk has " + status.channels.length + " channels and " + status.mixes.length + " " + (desk.mixesLabel || "mixes") + "."
        : "Waiting for the desk" + (where ? " at " + where : "") + ". Check it's on the same network and remote control is turned on."}
    </p> : null}
    <Message message={message} />
    <div className="setup-actions">
      {saved && status.loaded ? null : <button type="button" className="setup-skip" onClick={next}>Set up the desk later</button>}
      {saved && status.loaded ? <Button kind="primary" onClick={next}>Continue</Button>
        : <><Button type="submit" kind={saved ? "plain" : "primary"} disabled={busy}>{saved ? "Try again" : "Connect"}</Button>
          {saved ? <Button kind="primary" onClick={next}>Continue anyway</Button> : null}</>}
    </div>
  </form>;
}

function PasswordStep({ status, reload, next }) {
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const { busy, message, run, setMessage } = useAction();
  const save = async event => {
    event.preventDefault();
    if (password.length < 8) { setMessage({ text: "Use at least 8 characters.", error: true }); return; }
    if (password !== again) { setMessage({ text: "The passwords don't match.", error: true }); return; }
    const done = await run(() => api("/api/admin/password", { method: "PUT", body: { password } }), "");
    if (done) { await reload(); next(); }
  };
  if (status.adminPasswordEnabled) return <div className="setup-body">
    <h2>Protect this dashboard</h2>
    <p>An admin password is set. Change it any time in System.</p>
    <div className="setup-actions"><Button kind="primary" onClick={next}>Continue</Button></div>
  </div>;
  return <form className="setup-body" onSubmit={save}>
    <h2>Protect this dashboard</h2>
    <p className="muted">Without a password, anyone on this network can open this dashboard, change the desk settings and see the musicians' PIN.</p>
    <div className="field-row">
      <Field label="Admin password" className="grow" type="password" autoComplete="new-password" value={password} onInput={event => setPassword(event.currentTarget.value)} disabled={busy} hint="At least 8 characters." />
      <Field label="Type it again" className="grow" type="password" autoComplete="new-password" value={again} onInput={event => setAgain(event.currentTarget.value)} disabled={busy} />
    </div>
    <Message message={message} />
    <div className="setup-actions">
      <button type="button" className="setup-skip" onClick={next}>Not now</button>
      <Button type="submit" kind="primary" disabled={busy}>Set password</Button>
    </div>
  </form>;
}

function MusiciansStep({ access, reloadAccess, next }) {
  // A new install has no PIN; setup starts on the safer choice.
  const [choice, setChoice] = useState("pin");
  const { busy, message, run } = useAction();
  if (!access) return <div className="setup-body"><p className="muted">Loading…</p></div>;
  const save = async event => {
    event.preventDefault();
    const enabled = choice === "pin";
    const done = enabled === access.enabled ? true : await run(() => api("/api/admin/access", { method: "PUT", body: { enabled } }), "");
    if (done) { await reloadAccess(); next(); }
  };
  return <form className="setup-body" onSubmit={save}>
    <h2>Who can connect</h2>
    <p className="muted">Musicians open the mixer on their phones. Choose whether they need a PIN first.</p>
    <fieldset className="setup-choices" disabled={busy}>
      <legend className="sr-only">Connection PIN</legend>
      <label className={"setup-choice" + (choice === "pin" ? " selected" : "")}>
        <input type="radio" name="access" checked={choice === "pin"} onChange={() => setChoice("pin")} />
        <span><span className="strong">Require a PIN (recommended)</span><span className="muted small">Each phone enters a 6-digit PIN once. Best on a venue or shared network.</span></span>
      </label>
      <label className={"setup-choice" + (choice === "open" ? " selected" : "")}>
        <input type="radio" name="access" checked={choice === "open"} onChange={() => setChoice("open")} />
        <span><span className="strong">No PIN</span><span className="muted small">Anyone on this network can open the mixer and change any mix.</span></span>
      </label>
    </fieldset>
    <Message message={message} />
    <div className="setup-actions"><Button type="submit" kind="primary" disabled={busy}>Continue</Button></div>
  </form>;
}

function ReadyStep({ status, access, finish, busy }) {
  return <div className="setup-body">
    <h2>Ready for musicians</h2>
    <p className="muted">Musicians scan this code or open the link on their phones, then choose their mix. It's on the Overview page whenever you need it.</p>
    <div className="connect setup-connect">
      <img className="qr" src={status.qr} alt="QR code for the mixer link" width="112" height="112" />
      <dl className="facts">
        <dt>Link</dt><dd className="mono wrap">{status.url}</dd>
        <dt>PIN</dt><dd>{access?.enabled ? <span className="pin-large">{access.pin.slice(0, 3)} {access.pin.slice(3)}</span> : <span className="muted">Not required</span>}</dd>
      </dl>
    </div>
    <p className="muted small">To choose which mixes and channels musicians see, and their names and colours, open Desk settings.</p>
    <div className="setup-actions">
      <Button kind="primary" onClick={finish} disabled={busy}>Open the dashboard</Button>
    </div>
  </div>;
}

export function Setup({ status, reload, access, reloadAccess }) {
  const [step, setStep] = useState(() => Math.min(steps.length - 1, Number(sessionStorage.getItem(STEP_KEY)) || 0));
  const { busy, message, run } = useAction();
  const go = index => { sessionStorage.setItem(STEP_KEY, String(index)); setStep(index); window.scrollTo(0, 0); };
  const next = () => go(Math.min(step + 1, steps.length - 1));
  const finish = async () => {
    const done = await run(() => api("/api/admin/setup/complete", { method: "POST" }), "");
    if (!done) return;
    sessionStorage.removeItem(STEP_KEY);
    window.location.hash = "overview";
    await reload();
  };
  const skip = async () => {
    if (await confirmAction({ title: "Skip setup?", text: "You can set up the desk, admin password and PIN any time in Desk settings, System and Clients.", confirm: "Skip setup" })) await finish();
  };
  return <div className="setup">
    <header className="setup-head">
      <span className="brand-mark">
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
          <line x1="5" y1="4" x2="5" y2="20" /><line x1="12" y1="4" x2="12" y2="20" /><line x1="19" y1="4" x2="19" y2="20" />
          <line x1="2.5" y1="9" x2="7.5" y2="9" /><line x1="9.5" y1="15" x2="14.5" y2="15" /><line x1="16.5" y1="7" x2="21.5" y2="7" />
        </svg>
        EarsMixer setup
      </span>
      {step < steps.length - 1 ? <button type="button" className="setup-skip" onClick={skip} disabled={busy}>Skip setup</button> : null}
    </header>
    <main className="setup-main">
      <h1 className="sr-only">First-time setup</h1>
      <ol className="setup-steps" aria-label="Setup steps">
        {steps.map(([id, title], index) => <li key={id} className={index === step ? "current" : index < step ? "done" : ""} aria-current={index === step ? "step" : undefined}>
          {index < step ? <button type="button" onClick={() => go(index)}><span className="setup-number">{index + 1}</span>{title}</button>
            : <span><span className="setup-number">{index + 1}</span>{title}</span>}
        </li>)}
      </ol>
      <section className="panel">
        {step === 0 ? <DeskStep status={status} next={next} />
          : step === 1 ? <PasswordStep status={status} reload={reload} next={next} />
          : step === 2 ? <MusiciansStep access={access} reloadAccess={reloadAccess} next={next} />
          : <ReadyStep status={status} access={access} finish={finish} busy={busy} />}
      </section>
      <Message message={message} />
    </main>
  </div>;
}
