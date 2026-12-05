import { render } from "preact";
import { useState } from "preact/hooks";
import "./styles.css";
import { useHashPage, usePolled } from "./hooks.js";
import { ConfirmHost, Icon } from "./ui.jsx";
import { Overview } from "./pages/Overview.jsx";
import { LiveMix } from "./pages/LiveMix.jsx";
import { Clients } from "./pages/Clients.jsx";
import { Templates } from "./pages/Templates.jsx";
import { DeskSettings } from "./pages/DeskSettings.jsx";
import { System } from "./pages/System.jsx";
import { Requests } from "./Requests.jsx";
import { Setup } from "./Setup.jsx";

const pages = {
  overview: { title: "Overview", icon: "overview" },
  "live-mix": { title: "Live mix", icon: "live" },
  clients: { title: "Clients", icon: "clients" },
  templates: { title: "Templates", icon: "templates" },
  "desk-settings": { title: "Desk settings", short: "Desk", icon: "desk" },
  system: { title: "System", icon: "system" },
};
const nav = [
  ["Monitor", ["overview", "live-mix"]],
  ["Access", ["clients"]],
  ["Setup", ["templates", "desk-settings", "system"]],
];
// Pages with nothing to show until the desk answers. They leave the sidebar while it
// is away, except the page already open, so a brief dropout doesn't move the engineer.
const needsDesk = new Set(["live-mix", "templates"]);

function StatusCell({ label, value, tone }) {
  return <div className="status-cell">
    <span className="eyebrow">{label}</span>
    <span className={"status-value" + (tone ? " text-" + tone : "")}>{value}</span>
  </div>;
}

function Dashboard() {
  const page = useHashPage(Object.keys(pages), "overview");
  const [selectedMix, setSelectedMix] = useState(() => Number(sessionStorage.getItem("adminSelectedMix")) || null);
  const selectMix = mix => { sessionStorage.setItem("adminSelectedMix", String(mix)); setSelectedMix(mix); };
  const status = usePolled(() => "/api/admin/status" + (page === "live-mix" && selectedMix ? "?mix=" + selectedMix : ""), 2000, [page, selectedMix]);
  const access = usePolled("/api/admin/access", 5000);
  const data = status.data;
  let host = "";
  try { host = data ? new URL(data.url).host : ""; } catch { host = data?.url || ""; }
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("adminSidebar") === "collapsed");
  const toggleSidebar = () => { localStorage.setItem("adminSidebar", collapsed ? "open" : "collapsed"); setCollapsed(!collapsed); };
  const deskAway = data ? !data.loaded : false;
  if (data?.setupPending) return <Setup status={data} reload={status.reload} access={access.data} reloadAccess={access.reload} />;
  return <div className="shell">
    <div className="topbar-wrap">
      <header className="topbar">
        <div className="brand">
          <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
            <line x1="5" y1="4" x2="5" y2="20" /><line x1="12" y1="4" x2="12" y2="20" /><line x1="19" y1="4" x2="19" y2="20" />
            <line x1="2.5" y1="9" x2="7.5" y2="9" /><line x1="9.5" y1="15" x2="14.5" y2="15" /><line x1="16.5" y1="7" x2="21.5" y2="7" />
          </svg>
          <span>EarsMixer</span>
        </div>
        <div className="status-strip" role="status" aria-label="System status">
          <StatusCell label="Desk" value={!data ? "…" : data.loaded ? "Connected" : "Waiting for desk"} tone={data && !data.loaded ? "warn" : null} />
          <StatusCell label="Scene" value={data?.scene || "—"} />
          <StatusCell label="Devices" value={data ? data.connections + " connected" : "…"} />
          <StatusCell label="Access" value={!access.data ? "…" : access.data.enabled ? "PIN required" : "Open"} />
          <StatusCell label="Server" value={host || "…"} />
        </div>
      </header>
    </div>
    <div className="frame">
      <nav className={"sidebar" + (collapsed ? " collapsed" : "")} aria-label="Admin">
        <div className="nav-groups">
          {nav.map(([section, all]) => [section, all.filter(id => !deskAway || !needsDesk.has(id) || id === page)]).map(([section, items]) => <div className="nav-group" key={section}>
            <div className="eyebrow nav-title">{section}</div>
            {items.map(id => <a key={id} href={"#" + id} title={collapsed ? pages[id].title : undefined} className={"nav-item" + (pages[id].short ? " has-short" : "") + (id === page ? " active" : "")} aria-label={pages[id].title} aria-current={id === page ? "page" : undefined}>
              <Icon name={pages[id].icon} /><span className="nav-label">{pages[id].title}</span>{pages[id].short ? <span className="nav-short">{pages[id].short}</span> : null}
            </a>)}
          </div>)}
        </div>
        <div className="sidebar-foot">
          {data?.version ? <span className="sidebar-version">Server {data.version}</span> : null}
          <button type="button" className="sidebar-toggle" onClick={toggleSidebar} aria-expanded={!collapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"}><Icon name="sidebar" /></button>
        </div>
      </nav>
      <main>
        <header className="page-head"><h1>{pages[page].title}</h1></header>
        {status.error && data ? <p className="banner" role="alert">Connection to the server lost. Reconnecting…</p> : null}
        {data ? <Requests requests={data.requests} reload={status.reload} /> : null}
        {!data ? <p className="empty">{status.error || "Loading…"}</p>
          : page === "overview" ? <Overview status={data} access={access.data} reload={status.reload} onSelectMix={selectMix} />
          : page === "live-mix" ? <LiveMix status={data} selectedMix={selectedMix} onSelect={selectMix} reload={status.reload} />
          : page === "clients" ? <Clients status={data} access={access.data} reloadAccess={access.reload} />
          : page === "templates" ? <Templates status={data} />
          : page === "desk-settings" ? <DeskSettings status={data} reload={status.reload} />
          : <System status={data} reload={status.reload} />}
      </main>
    </div>
  </div>;
}

// One confirmation host for setup and the dashboard alike.
render(<><Dashboard /><ConfirmHost /></>, document.getElementById("app"));
