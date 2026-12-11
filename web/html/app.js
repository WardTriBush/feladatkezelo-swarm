// Feladatkezelő frontend – a böngésző csak a web service-szel beszél (/api/...),
// a kéréseket az nginx továbbítja az "api" Swarm service-nek.

const $ = (id) => document.getElementById(id);

const STATUS_LABEL = { todo: "Teendő", doing: "Folyamatban", done: "Kész" };
const NEXT_STATUS = { todo: "doing", doing: "done", done: "todo" };
const PRIO_LABEL = { low: "Alacsony", normal: "Közepes", high: "Magas" };
const PRIO_RANK = { high: 0, normal: 1, low: 2 };

let tasks = [];          // a legutóbb betöltött lista
let editing = null;      // a panelben szerkesztett feladat (null = új)
let lastFocus = null;    // a panel bezárása után ide tér vissza a fókusz

// ---------------------------------------------------------------- API
function showHosts(res) {
  const web = res.headers.get("X-Web-Host");
  const apiHost = res.headers.get("X-Served-By");
  if (web) $("web-host").textContent = web;
  if (apiHost) $("api-host").textContent = apiHost;
}

async function api(path, options = {}) {
  const res = await fetch(path, { headers: { "Content-Type": "application/json" }, ...options });
  showHosts(res);
  if (!res.ok) {
    let msg = `Hiba (${res.status})`;
    try { msg = (await res.json()).error || msg; } catch (_) { /* nem JSON */ }
    throw new Error(msg);
  }
  return res.status === 204 ? null : res.json();
}

let toastTimer;
function toast(msg) {
  $("form-error").textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $("form-error").textContent = ""; }, 5000);
}

// ---------------------------------------------------------------- Kiszolgáló infó (ki/be)
const INFO_KEY = "feladatkezelo.showInfo";
const infoVisible = () => document.body.classList.contains("show-info");

function setInfoVisible(on) {
  document.body.classList.toggle("show-info", on);
  $("info-toggle").setAttribute("aria-pressed", String(on));
  try { localStorage.setItem(INFO_KEY, on ? "1" : "0"); } catch (_) { /* nem elérhető */ }
}
function savedInfoSetting() {
  try { return localStorage.getItem(INFO_KEY) === "1"; } catch (_) { return false; }
}

async function loadInfo() {
  const box = $("sys-status");
  try {
    const info = await api("/api/info");
    $("db-status").textContent = info.db_ok ? "elérhető" : "nem elérhető";
    $("version").textContent = info.version;
    box.classList.toggle("ok", info.db_ok);
    box.classList.toggle("down", !info.db_ok);
    $("sys-text").textContent = info.db_ok ? "Minden szolgáltatás fut" : "Az adatbázis nem érhető el";
  } catch (_) {
    box.classList.remove("ok"); box.classList.add("down");
    $("sys-text").textContent = "Az API nem érhető el";
    $("db-status").textContent = "nem elérhető";
  }
}

// ---------------------------------------------------------------- Dátumok
function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const isOverdue = (t) => t.due_date && t.status !== "done" && t.due_date < todayISO();

function dueInfo(t) {
  if (!t.due_date) return { text: "Nincs", cls: "due-none" };
  const days = Math.round((new Date(t.due_date) - new Date(todayISO())) / 86400000);
  const pretty = new Date(t.due_date).toLocaleDateString("hu-HU", { month: "short", day: "numeric" });
  if (t.status === "done") return { text: pretty, cls: "" };
  if (days < 0) return { text: `Lejárt, ${pretty}`, cls: "due-over" };
  if (days === 0) return { text: "Ma", cls: "due-soon" };
  if (days === 1) return { text: "Holnap", cls: "due-soon" };
  return { text: pretty, cls: "" };
}

// ---------------------------------------------------------------- Összesítő
function renderOverview() {
  const n = { todo: 0, doing: 0, done: 0 };
  tasks.forEach((t) => { n[t.status] += 1; });
  const overdue = tasks.filter(isOverdue).length;
  const total = tasks.length;

  $("ov-todo").textContent = n.todo;
  $("ov-doing").textContent = n.doing;
  $("ov-done").textContent = n.done;
  $("ov-overdue").textContent = overdue;
  $("ov-overdue").parentElement.classList.toggle("has", overdue > 0);

  const segs = $("ov-bar").children;
  ["todo", "doing", "done"].forEach((k, i) => {
    segs[i].style.width = total ? `${(n[k] / total) * 100}%` : "0";
  });

  const line = $("ov-line");
  if (!total) { line.textContent = "Még nincs feladat."; return; }
  const pct = Math.round((n.done / total) * 100);
  line.innerHTML = "";
  const strong = document.createElement("strong");
  strong.textContent = `${pct}%`;
  line.append(strong, ` kész a(z) ${total} feladatból`);
}

// ---------------------------------------------------------------- Lista
function visibleTasks() {
  const q = $("search").value.trim().toLowerCase();
  const fs = $("f-status").value;
  const fp = $("f-priority").value;
  const sort = $("sort").value;

  const list = tasks.filter((t) => {
    if (q && !`${t.title} ${t.description}`.toLowerCase().includes(q)) return false;
    if (fs === "overdue" ? !isOverdue(t) : fs && t.status !== fs) return false;
    if (fp && t.priority !== fp) return false;
    return true;
  });

  const doneLast = (a, b) => (a.status === "done") - (b.status === "done");
  const byDue = (a, b) => (a.due_date || "9999") .localeCompare(b.due_date || "9999");
  const byNew = (a, b) => b.created_at.localeCompare(a.created_at);
  const byPrio = (a, b) => PRIO_RANK[a.priority] - PRIO_RANK[b.priority];
  const order = { due: [byDue, byPrio], new: [byNew], priority: [byPrio, byDue] }[sort];

  return list.sort((a, b) => doneLast(a, b) || order.reduce((r, f) => r || f(a, b), 0) || byNew(a, b));
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;   // textContent -> nincs XSS
  return e;
}

function renderList() {
  const body = $("task-list");
  body.innerHTML = "";
  const list = visibleTasks();

  const filtered = tasks.length > 0 && list.length === 0;
  $("empty").hidden = list.length > 0;
  $("empty-title").textContent = filtered ? "Nincs találat" : "Üres a lista";
  $("empty-text").textContent = filtered
    ? "Módosíts a keresésen vagy a szűrőkön."
    : "Az első feladatot az „Új feladat” gombbal veheted fel.";

  for (const t of list) {
    const tr = el("tr", t.status === "done" ? "is-done" : "");

    // kész
    const c1 = el("td", "col-check");
    const check = el("input", "check");
    check.type = "checkbox";
    check.checked = t.status === "done";
    check.setAttribute("aria-label", `Kész: ${t.title}`);
    check.addEventListener("change", () => patch(t, { status: check.checked ? "done" : "todo" }));
    c1.append(check);

    // cím, leírás (kattintásra szerkesztés)
    const c2 = el("td");
    const open = el("button", "task-open");
    open.type = "button";
    open.append(el("span", "task-title", t.title));
    if (t.description) open.append(el("span", "task-desc", t.description));
    open.append(el("span", "task-meta tech", `#${t.id} · létrehozta: ${t.created_by}`));
    open.addEventListener("click", () => openDrawer(t));
    c2.append(open);

    // prioritás
    const c3 = el("td", "col-prio");
    const prio = el("span", `prio prio-${t.priority}`);
    const bars = el("span", "prio-bars");
    bars.setAttribute("aria-hidden", "true");
    bars.append(el("i"), el("i"), el("i"));
    prio.append(bars, PRIO_LABEL[t.priority]);
    c3.append(prio);

    // határidő
    const d = dueInfo(t);
    const c4 = el("td", "col-due");
    c4.append(el("span", `due ${d.cls}`, d.text));

    // állapot – kattintásra a következőre lép
    const c5 = el("td", "col-status");
    const st = el("button", `status status-${t.status}`, STATUS_LABEL[t.status]);
    st.type = "button";
    st.title = `Váltás erre: ${STATUS_LABEL[NEXT_STATUS[t.status]]}`;
    st.setAttribute("aria-label", `Állapot: ${STATUS_LABEL[t.status]}. Váltás erre: ${STATUS_LABEL[NEXT_STATUS[t.status]]}`);
    st.addEventListener("click", () => patch(t, { status: NEXT_STATUS[t.status] }));
    c5.append(st);

    tr.append(c1, c2, c3, c4, c5);
    body.append(tr);
  }
}

function render() { renderOverview(); renderList(); }

// Frissítésenként egyetlen kérés megy ki, így a round-robin elosztás miatt
// az "API replika" kérésenként váltakozik (a kiszolgáló infóban látszik).
async function load() {
  try {
    tasks = await api("/api/tasks");
    render();
  } catch (e) {
    toast(`A lista nem töltődött be: ${e.message}`);
  }
}

async function patch(t, fields) {
  const before = { ...t };
  Object.assign(t, fields);               // azonnal látszódjon a változás
  render();
  try {
    Object.assign(t, await api(`/api/tasks/${t.id}`, { method: "PATCH", body: JSON.stringify(fields) }));
    render();
  } catch (e) {
    Object.assign(t, before);
    render();
    toast(`A módosítás nem mentődött: ${e.message}`);
  }
}

// ---------------------------------------------------------------- Panel (új / szerkesztés)
const form = $("task-form");

function setRadio(name, value) {
  form.querySelectorAll(`input[name="${name}"]`).forEach((r) => { r.checked = r.value === value; });
}
const getRadio = (name) => form.querySelector(`input[name="${name}"]:checked`).value;

function openDrawer(t = null) {
  editing = t;
  lastFocus = document.activeElement;
  $("drawer-title").textContent = t ? "Feladat szerkesztése" : "Új feladat";
  $("save-btn").textContent = t ? "Változások mentése" : "Feladat hozzáadása";
  $("delete-btn").hidden = !t;
  $("title").value = t ? t.title : "";
  $("title").removeAttribute("aria-invalid");
  $("description").value = t ? t.description : "";
  $("due").value = t && t.due_date ? t.due_date : "";
  setRadio("priority", t ? t.priority : "normal");
  setRadio("status", t ? t.status : "todo");
  $("drawer-meta").textContent = t
    ? `#${t.id} · felvette: ${t.created_by} · ${new Date(t.created_at).toLocaleString("hu-HU")}`
    : "";
  $("drawer-error").textContent = "";

  $("drawer-backdrop").hidden = false;
  $("drawer").hidden = false;
  document.body.style.overflow = "hidden";
  $("title").focus();
}

function closeDrawer() {
  $("drawer").hidden = true;
  $("drawer-backdrop").hidden = true;
  document.body.style.overflow = "";
  editing = null;
  if (lastFocus) lastFocus.focus();
}

form.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const title = $("title").value.trim();
  if (!title) {
    $("drawer-error").textContent = "Adj meg egy címet a feladatnak.";
    $("title").setAttribute("aria-invalid", "true");
    $("title").focus();
    return;
  }
  const payload = {
    title,
    description: $("description").value,
    priority: getRadio("priority"),
    status: getRadio("status"),
    due_date: $("due").value || null,
  };
  $("save-btn").disabled = true;
  try {
    if (editing) {
      await api(`/api/tasks/${editing.id}`, { method: "PATCH", body: JSON.stringify(payload) });
    } else {
      await api("/api/tasks", { method: "POST", body: JSON.stringify(payload) });
    }
    closeDrawer();
    load();
  } catch (e) {
    $("drawer-error").textContent = `Nem sikerült menteni: ${e.message}`;
  } finally {
    $("save-btn").disabled = false;
  }
});

$("delete-btn").addEventListener("click", async () => {
  if (!editing || !confirm(`Biztosan törlöd ezt a feladatot?\n\n„${editing.title}”`)) return;
  try {
    await api(`/api/tasks/${editing.id}`, { method: "DELETE" });
    closeDrawer();
    load();
  } catch (e) {
    $("drawer-error").textContent = `A törlés nem sikerült: ${e.message}`;
  }
});

$("new-task").addEventListener("click", () => openDrawer());
$("drawer-close").addEventListener("click", closeDrawer);
$("cancel-btn").addEventListener("click", closeDrawer);
$("drawer-backdrop").addEventListener("click", closeDrawer);
$("title").addEventListener("input", () => $("title").removeAttribute("aria-invalid"));

document.addEventListener("keydown", (ev) => {
  if ($("drawer").hidden) return;
  if (ev.key === "Escape") { closeDrawer(); return; }
  if (ev.key === "Tab") {                 // a fókusz maradjon a panelen belül
    const f = [...$("drawer").querySelectorAll("button:not([hidden]), input, textarea")]
      .filter((x) => !x.disabled && x.offsetParent !== null);
    const first = f[0], last = f[f.length - 1];
    if (ev.shiftKey && document.activeElement === first) { last.focus(); ev.preventDefault(); }
    else if (!ev.shiftKey && document.activeElement === last) { first.focus(); ev.preventDefault(); }
  }
});

// ---------------------------------------------------------------- Szűrők, indulás
["search", "f-status", "f-priority", "sort"].forEach((id) =>
  $(id).addEventListener(id === "search" ? "input" : "change", renderList));
$("refresh").addEventListener("click", load);
$("info-toggle").addEventListener("click", () => {
  setInfoVisible(!infoVisible());
  if (infoVisible()) loadInfo();
});

setInfoVisible(savedInfoSetting());  // alapból rejtve
load();
loadInfo();                          // rendszerállapot az oldalsávba
