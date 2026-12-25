// SehatDesa app wiring: loads the published artifacts, registers the site
// actions, starts the browser runtime, and drives the chat UI.

import { createRuntime } from "./runtime.js";
import { createDemoEngine } from "./demo-engine.js";
import { createSiteActions, bookingStore } from "./site-actions.js";
import { auditSite } from "./conformance.js";

const $ = (s) => document.querySelector(s);
const PEER_DEFAULT_BASE = "https://cdn.jsdelivr.net/gh/bubu-agent/sehatdesa-apotek@main/";
const PEER_PAGES_BASE = "https://bubu-agent.github.io/sehatdesa-apotek/";

let peerBase = PEER_DEFAULT_BASE;
let facilities = [];
let runtime = null;

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function md(text) {
  // Minimal safe Markdown: **bold**, line breaks, lists, links are escaped.
  const esc = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return esc
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/^[-•]\s+(.+)$/gm, "<li>$1</li>")
    .replace(/\n/g, "<br>");
}

function addMessage(role, html) {
  const wrap = $("#chat");
  const row = el("div", "msg " + role);
  const bubble = el("div", "bubble");
  bubble.innerHTML = html;
  row.appendChild(bubble);
  wrap.appendChild(row);
  wrap.scrollTop = wrap.scrollHeight;
}

function traceLine(entry) {
  const t = $("#trace");
  if (!t) return;
  const labels = {
    manifest_loaded: "Manifest loaded",
    network_loaded: "Network loaded",
    run_start: "Run started",
    tool_call: "Tool call",
    agent_answer: "Agent answered",
    peer_consent: "Peer consent given",
    peer_loaded: "Peer network loaded",
    run_done: "Run finished",
    run_error: "Run error",
  };
  const label = labels[entry.type] || entry.type;
  const detail = entry.tool ? `${entry.from} → ${entry.tool}`
    : entry.network ? `${entry.network} @ ${entry.origin || ""}`
    : entry.agent ? `${entry.agent} (${entry.steps || ""} steps)`
    : entry.message ? entry.message
    : entry.error || entry.url || "";
  const line = el("div", "trace-line");
  line.innerHTML = `<span class="trace-time">${entry.t.slice(11, 19)}</span> <strong>${label}</strong> ${detail ? "— " + detail.replace(/</g, "&lt;") : ""}`;
  t.prepend(line);
  while (t.children.length > 60) t.lastChild.remove();
}

function modal({ title, body, confirmLabel, cancelLabel }) {
  return new Promise((resolve) => {
    const overlay = el("div", "modal-overlay");
    const box = el("div", "modal");
    box.appendChild(el("h3", null, title));
    const p = el("p", null, body);
    box.appendChild(p);
    const row = el("div", "modal-row");
    const ok = el("button", "btn primary", confirmLabel || "Allow");
    const no = el("button", "btn", cancelLabel || "Decline");
    ok.onclick = () => { overlay.remove(); resolve(true); };
    no.onclick = () => { overlay.remove(); resolve(false); };
    row.appendChild(no); row.appendChild(ok);
    box.appendChild(row);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    // Fail-closed focus: focus the dialog box itself (tabindex=-1), NEVER
    // either button. The Enter keypress that sent the chat message is still
    // being processed when this modal opens; whichever button is focused at
    // that moment gets clicked by that same keypress — Confirm would silently
    // approve the write/peer contact, Decline would silently refuse it. A
    // focused <div> ignores Enter, so the visitor must deliberately click
    // (or Tab to) a button. This modal is the only gate for booking writes
    // and peer contact, so it must never be auto-answered.
    box.tabIndex = -1;
    box.focus();
  });
}

async function init() {
  facilities = await (await fetch("./data/facilities.json")).json();

  const settings = JSON.parse(localStorage.getItem("sehatdesa.settings.v1") || "{}");
  const demoMode = settings.demo !== false; // demo mode is ON by default
  const apiKey = settings.apiKey || "";
  const model = settings.model || "openai/gpt-4o-mini";

  const siteActions = createSiteActions({ facilities, store: bookingStore });
  const getFacilities = async (a) => siteActions[0].handler(a);
  const getSlots = async (a) => siteActions[1].handler(a);
  const bookVisit = async (a) => siteActions[2].handler(a);
  const getStock = async (medicine) => {
    try {
      const res = await fetch(peerBase + "data/stock.json", { credentials: "omit" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const stock = await res.json();
      return stock.find((s) => s.name.toLowerCase() === medicine.toLowerCase()) || null;
    } catch {
      return null;
    }
  };

  runtime = createRuntime({
    model,
    getKey: () => (demoMode ? null : (localStorage.getItem("sehatdesa.settings.v1") ? JSON.parse(localStorage.getItem("sehatdesa.settings.v1")).apiKey || "" : "")),
    demo: createDemoEngine({ getFacilities, getSlots, bookVisit, getStock }),
    onTrace: traceLine,
    onConsent: async ({ origin, network: net, purpose }) =>
      modal({
        title: "Contact another agent website?",
        body: `SehatDesa wants to load the "${net}" agent network from ${origin} to: ${purpose}. The peer runs in YOUR browser, uses your router and limits, and never receives your LLM key.`,
        confirmLabel: "Allow this contact",
        cancelLabel: "Decline",
      }),
    onActionConfirm: async ({ action, args, effect }) =>
      modal({
        title: "Confirm this action",
        body: `The agent wants to run "${action}" (${effect}) with: ${JSON.stringify(args)}. Nothing is written until you confirm.`,
        confirmLabel: "Confirm",
        cancelLabel: "Cancel",
      }),
    onPeerLoaded: (peer) => {
      peerBase = peer.base;
      // The peer's stock-check action reads the peer's PUBLIC stock list.
      // No key is ever sent to the peer origin.
      runtime.registerAction({
        name: "apotek_check_stock",
        description: "Checks medicine stock from the Apotek peer's public stock list.",
        effect: "read",
        parameters: { type: "object", properties: { medicine: { type: "string" }, quantity: { type: "integer" } }, required: ["medicine"] },
        handler: async ({ medicine }) => {
          const s = await getStock(medicine);
          if (!s) return { status: "succeeded", ok: false, reason: `No stock information for "${medicine}".` };
          return { status: "succeeded", result: s };
        },
      });
    },
  });

  for (const a of siteActions) runtime.registerAction(a);

  try {
    await runtime.loadManifest("./agent-manifest.json");
    await runtime.loadNetwork("./sehatdesa_health_post.network.json");
    await runtime.loadLinks("./links.json");
  } catch (e) {
    addMessage("agent", `<strong>Startup error:</strong> ${String(e.message || e).replace(/</g, "&lt;")}`);
    return;
  }

  // Settings UI.
  $("#demo-toggle").checked = demoMode;
  $("#api-key").value = apiKey;
  $("#model").value = model;
  $("#mode-label").textContent = demoMode
    ? "Demo mode (no LLM) — the agent network runs on built-in rules so anyone can try it with no key."
    : "Live LLM mode — the agent network calls your Otari router with your key.";
  $("#settings-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const next = {
      demo: $("#demo-toggle").checked,
      apiKey: $("#api-key").value.trim(),
      model: $("#model").value.trim() || "openai/gpt-4o-mini",
    };
    localStorage.setItem("sehatdesa.settings.v1", JSON.stringify(next));
    location.reload();
  });
  $("#clear-key").addEventListener("click", () => {
    const s = JSON.parse(localStorage.getItem("sehatdesa.settings.v1") || "{}");
    delete s.apiKey;
    localStorage.setItem("sehatdesa.settings.v1", JSON.stringify(s));
    $("#api-key").value = "";
  });

  // Chat.
  const send = async () => {
    const input = $("#chat-input");
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    addMessage("user", md(text));
    addMessage("agent", "<em>Thinking…</em>");
    const thinkingRow = $("#chat .msg.agent:last-child");
    const out = await runtime.run(text);
    if (thinkingRow) thinkingRow.remove();
    if (out.status === "succeeded") addMessage("agent", md(out.text || "(no answer)"));
    else addMessage("agent", `<strong>Something went wrong:</strong> ${String(out.reason || "unknown error").replace(/</g, "&lt;")}<br>Nothing was written. Try again or switch to Demo mode.`);
    renderBookings();
  };
  $("#send-btn").addEventListener("click", send);
  $("#chat-input").addEventListener("keydown", (e) => {
    // While a confirm/consent modal is open, Enter must not send: the modal
    // owns the keyboard until the visitor answers it.
    if (e.key === "Enter" && !document.querySelector(".modal-overlay")) send();
  });
  document.querySelectorAll("[data-sample]").forEach((b) =>
    b.addEventListener("click", () => { $("#chat-input").value = b.dataset.sample; send(); }));

  // Conformance panel.
  $("#run-audit").addEventListener("click", async () => {
    const box = $("#audit-results");
    box.innerHTML = "<em>Running the 7 interoperability checks…</em>";
    const res = await auditSite(location.href.replace(/\/[^/]*$/, "/"));
    box.innerHTML = res.checks.map((c) =>
      `<div class="audit-line ${c.status}"><strong>${c.status === "pass" ? "PASS" : "FAIL"}</strong> — ${c.label}<br><span>${c.detail.replace(/</g, "&lt;")}</span></div>`).join("");
  });

  // Public API for other agent sites (spec: window.OpenAgenticWeb).
  window.OpenAgenticWeb = {
    manifest: () => runtime.getState().manifest,
    run: (msg) => runtime.run(msg),
    callTool: async (name, args) => {
      const out = await runtime.run(`Call ${name} with ${JSON.stringify(args)}`);
      return out;
    },
    getState: () => runtime.getState(),
  };

  renderBookings();
  addMessage("agent", md("Hello! I am the SehatDesa health-post assistant. I can check symptoms, find the nearest open clinic, book a visit, and ask our pharmacy peer about medicine stock.\n\nTry one of the sample questions below."));
}

function renderBookings() {
  const list = bookingStore.list();
  const box = $("#bookings");
  if (!box) return;
  box.innerHTML = list.length === 0
    ? "<em>No visits booked yet on this browser.</em>"
    : list.slice(-5).reverse().map((b) =>
      `<div class="booking"><strong>${b.visit_id}</strong> — ${b.facility_name}, ${b.date} ${b.time}, ${b.visitor_name}</div>`).join("");
}

document.addEventListener("DOMContentLoaded", init);
