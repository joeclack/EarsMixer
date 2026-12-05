// Levels arrive as fader positions (0..1) and pan as -1..1 with 0 in the centre.
export function levelNumber(level) {
  return Number.isFinite(level) ? Math.round(Math.max(0, Math.min(1, level)) * 100) : null;
}
export function levelText(level) {
  const value = levelNumber(level);
  return value === null ? "—" : value === 0 ? "off" : String(value);
}
// The send level in dB, using the browser mixer's fader curve. Off is -Infinity.
export function levelDb(level) {
  if (!Number.isFinite(level)) return null;
  if (level <= 0) return -Infinity;
  return Math.max(-150, Math.min(10, Math.log10(Math.min(1, level) * 100) * 50 - 90));
}
export function dbText(level) {
  const db = levelDb(level);
  if (db === null) return "—";
  if (db <= -150) return "−∞";
  const rounded = Number(db.toFixed(1));
  return (rounded > 0 ? "+" : rounded < 0 ? "−" : "") + Math.abs(rounded);
}
// Where 0 dB sits on a fader, as a fraction of its travel.
export const UNITY = Math.pow(100, 0.9) / 100;
export function panText(pan) {
  if (!Number.isFinite(pan)) return "";
  const amount = Math.round(Math.abs(pan) * 100);
  return amount === 0 ? "C" : (pan < 0 ? "L" : "R") + amount;
}
export function ago(time, now = Date.now()) {
  if (!time) return "never";
  const seconds = Math.max(0, Math.round((now - time) / 1000));
  if (seconds < 5) return "now";
  if (seconds < 60) return seconds + " s ago";
  if (seconds < 3600) return Math.round(seconds / 60) + " min ago";
  if (seconds < 86400) return Math.round(seconds / 3600) + " h ago";
  return new Date(time).toLocaleDateString();
}
export function clock(time) {
  return new Date(time).toLocaleTimeString([], { hour12: false });
}
export function rgb(colour) {
  const parts = String(colour ?? "").split(",").map(part => Number(part.trim()));
  return parts.length === 3 && parts.every(part => Number.isFinite(part) && part >= 0 && part <= 255)
    ? "rgb(" + parts.map(Math.round).join(", ") + ")" : "rgb(100, 116, 139)";
}
// Streamed levels are in dB and pans -1..1; convert levels to fader positions like the server does.
export function parseLiveUpdate(message) {
  const send = message?.send;
  if (!send || typeof send !== "object" || !Number.isInteger(send.channel) || !Number.isInteger(send.mix)) return null;
  const { parameter, value } = send;
  if ((parameter !== "level" && parameter !== "pan") || !Number.isFinite(value)) return null;
  return {
    channel: send.channel, mix: send.mix, field: parameter,
    value: parameter === "level"
      ? (value <= -150 ? 0 : Math.max(0, Math.min(1, Math.pow(100, (value + 90) / 100) / 100)))
      : Math.max(-1, Math.min(1, value)),
  };
}
// Merge a run of changes to the same control into one line, newest first.
export function coalesceLog(entries) {
  const result = [];
  for (const entry of entries) {
    const previous = result[result.length - 1];
    if (previous && previous.client === entry.client && previous.type === entry.type && previous.mix === entry.mix &&
      entry.type !== "request" && (entry.type === "mix" || previous.channel === entry.channel)) {
      previous.at = entry.at; previous.to = entry.value;
      continue;
    }
    result.push({ ...entry, from: entry.previousValue ?? null, to: entry.value });
  }
  return result.reverse();
}
export function changeText(entry) {
  if (entry.type === "mix") return entry.mix == null ? "Chose no mix" : "Opened " + (entry.mixLabel || "Mix " + entry.mix);
  if (entry.type === "request") return "Asked: " + entry.label + (entry.text ? " — " + entry.text : "");
  const name = entry.channelLabel || "Channel " + entry.channel;
  if (entry.type === "mute") return name + (entry.to ? " unmuted" : " muted");
  const show = entry.type === "level" ? dbText : value => panText(value) || "C";
  const changed = entry.from !== null && Math.abs(entry.from - entry.to) > 0.005;
  const unit = entry.type === "level" && dbText(entry.to) !== "−∞" ? " dB" : "";
  return name + (entry.type === "pan" ? " pan " : " ") + (changed ? show(entry.from) + " → " + show(entry.to) : show(entry.to)) + unit;
}
// Every client's log as one list, newest first.
export function activity(status, limit = 30) {
  const all = [];
  for (const client of [...(status?.clients || []), ...(status?.disconnectedClients || [])]) {
    const name = client.username || client.deviceName || "Unnamed device";
    const entries = (client.log || []).map(entry => ({ ...entry, client: client.id, name }));
    all.push(...coalesceLog(entries));
  }
  return all.sort((a, b) => b.at - a.at).slice(0, limit);
}
export function clientName(client) {
  return client.username || client.deviceName || "Unnamed device";
}
