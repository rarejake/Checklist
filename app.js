// app.js — Plain HTML/JS checklist app with:
// - Guest mode (localStorage)
// - Optional Sign-in with Google via Supabase (syncs state_json per user)
// - Sidebar: inline rename (contenteditable), drag/drop, indentation
// - Checklists: nesting, collapse headings, smooth editing, drag UX (before/after + drop-into-heading)
// - Dashboard: modules + "Edit layout" toggle (drag/reorder + resize + add/remove)
// - Settings: separate page route (#settings)
//
// REQUIREMENTS in index.html:
// - Buttons: #btnNewFolder #btnNewChecklist #btnNewDashboard #btnSettings #btnAuth
// - Divs: #tree #panel
// - Include Supabase CDN BEFORE this file:
//   <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>

///////////////////////////////
// Supabase configuration
///////////////////////////////
// Fill these in:
const SUPABASE_URL = "https://mcgiidtarephhyurqhro.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_nRrTeDua53sB_MfWSDSujw_YkYElumu";

// IMPORTANT: do NOT declare a global variable named `supabase`.
// Supabase CDN uses window.supabase, which can be non-configurable.
const hasSupabaseLib = typeof window.supabase !== "undefined";
const hasSupabaseConfig =
  SUPABASE_URL.startsWith("https://") &&
  SUPABASE_ANON_KEY &&
  !SUPABASE_ANON_KEY.includes("YOUR_");

// Use a different variable name:
const sb = (hasSupabaseLib && hasSupabaseConfig)
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

let session = null;
let cloudEnabled = false;

///////////////////////////////
// Helpers / DOM
///////////////////////////////
const $ = (sel) => document.querySelector(sel);
const uid = () => Math.random().toString(36).slice(2, 10);
const STORAGE_KEY = "checklist_state_v5_plain";

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
function escapeAttr(s) {
  return escapeHtml(s).replaceAll("\n", " ");
}
function isContainer(node) {
  return node?.type === "folder" || node?.type === "dashboard";
}

///////////////////////////////
// Themes
///////////////////////////////
const THEMES = {
  ocean: {
    "--bg": "#0b1020",
    "--panel": "#0f1730",
    "--panel2": "#0c142a",
    "--text": "#e7ecff",
    "--muted": "#aab3d6",
    "--border": "rgba(255,255,255,0.08)",
    "--accent": "#6aa6ff",
    "--accent2": "rgba(106,166,255,0.12)",
  },
  light: {
    "--bg": "#f6f7fb",
    "--panel": "#ffffff",
    "--panel2": "#ffffff",
    "--text": "#10162a",
    "--muted": "#5a647f",
    "--border": "rgba(10,20,40,0.12)",
    "--accent": "#2f6dff",
    "--accent2": "rgba(47,109,255,0.10)",
  },
  grape: {
    "--bg": "#0f0a1a",
    "--panel": "#171027",
    "--panel2": "#120c20",
    "--text": "#f2eaff",
    "--muted": "#c4b3df",
    "--border": "rgba(255,255,255,0.10)",
    "--accent": "#b78cff",
    "--accent2": "rgba(183,140,255,0.12)",
  },
};

function applyTheme(themeName) {
  const theme = THEMES[themeName] || THEMES.ocean;
  for (const k in theme) document.documentElement.style.setProperty(k, theme[k]);
}

///////////////////////////////
// Migration (old blocks -> items)
///////////////////////////////
function migrateBlocksToItems(blocks) {
  const now = Date.now();
  let order = 0;
  return (blocks || []).map((b) => {
    if (b.kind === "heading" || b.kind === "subheading") {
      return {
        id: b.id || uid(),
        kind: "heading",
        text: b.text || "Heading",
        parentId: null,
        order: order++,
        createdAt: now,
        done: false,
        doneAt: null,
        priority: "none",
        collapsed: false,
      };
    }
    return {
      id: b.id || uid(),
      kind: "item",
      text: b.text || "Item",
      parentId: null,
      order: order++,
      createdAt: now,
      done: !!b.done,
      doneAt: b.done ? now : null,
      priority: "none",
      collapsed: false,
    };
  });
}

///////////////////////////////
// Default state
///////////////////////////////
const defaultState = {
  selectedId: "root-dashboard",
  settings: { theme: "ocean" },
  nodes: {
    root: {
      id: "root",
      type: "folder",
      title: "Workspace",
      parentId: null,
      children: ["root-dashboard", "sample-checklist"],
    },
    "root-dashboard": {
      id: "root-dashboard",
      type: "dashboard",
      title: "Overview",
      parentId: "root",
      children: [],
      editMode: false,
      modules: [
        { id: uid(), type: "stats", title: "Stats", span: 12 },
        { id: uid(), type: "completion", title: "Completion", span: 12 },
        { id: uid(), type: "pie", title: "Done vs Remaining", span: 12 },
        { id: uid(), type: "table", title: "By checklist", span: 12 },
      ],
    },
    "sample-checklist": {
      id: "sample-checklist",
      type: "checklist",
      title: "Sample checklist",
      parentId: "root",
      items: [
        {
          id: uid(),
          kind: "heading",
          text: "School",
          parentId: null,
          order: 0,
          createdAt: Date.now(),
          done: false,
          doneAt: null,
          priority: "none",
          collapsed: false,
        },
        {
          id: uid(),
          kind: "item",
          text: "Buy notebook",
          parentId: null,
          order: 1,
          createdAt: Date.now(),
          done: false,
          doneAt: null,
          priority: "med",
          collapsed: false,
        },
        {
          id: uid(),
          kind: "item",
          text: "Finish homework",
          parentId: null,
          order: 2,
          createdAt: Date.now(),
          done: true,
          doneAt: Date.now(),
          priority: "high",
          collapsed: false,
        },
      ],
    },
  },
};

///////////////////////////////
// Load/save state (local + optional cloud)
///////////////////////////////
function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : defaultState;

    if (!parsed.settings) parsed.settings = { theme: "ocean" };
    if (!parsed.settings.theme) parsed.settings.theme = "ocean";

    for (const id in parsed.nodes) {
      const n = parsed.nodes[id];
      if (!n) continue;

      if (n.type === "folder" || n.type === "dashboard") {
        if (!Array.isArray(n.children)) n.children = [];
      }
      if (n.type === "dashboard") {
        if (!Array.isArray(n.modules)) n.modules = [];
        if (typeof n.editMode !== "boolean") n.editMode = false;
        for (const m of n.modules) if (!m.span) m.span = 12;
      }
      if (n.type === "checklist") {
        if (!Array.isArray(n.items) && Array.isArray(n.blocks)) {
          n.items = migrateBlocksToItems(n.blocks);
          delete n.blocks;
        }
        if (!Array.isArray(n.items)) n.items = [];
      }
    }

    if (!parsed.nodes.root) return defaultState;
    if (!parsed.selectedId || !parsed.nodes[parsed.selectedId]) parsed.selectedId = "root-dashboard";

    return parsed;
  } catch {
    return defaultState;
  }
}

let state = loadState();

let cloudSaveTimer = null;
function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));

  if (cloudEnabled) {
    clearTimeout(cloudSaveTimer);
    cloudSaveTimer = setTimeout(() => {
      saveCloudState(state).catch(console.error);
    }, 400);
  }
}

///////////////////////////////
// Routing (#settings)
///////////////////////////////
function getRoute() {
  return location.hash === "#settings" ? "settings" : "app";
}
window.addEventListener("hashchange", () => render());

///////////////////////////////
// Supabase auth + cloud state
///////////////////////////////
async function refreshSession() {
  if (!sb) {
    session = null;
    cloudEnabled = false;
    updateAuthButton();
    return;
  }
  const { data, error } = await sb.auth.getSession();
  if (error) console.error(error);
  session = data?.session || null;
  cloudEnabled = !!session;
  updateAuthButton();
}

function updateAuthButton() {
  const btn = $("#btnAuth");
  if (!btn) return;

  if (!sb) {
    btn.textContent = "Auth disabled";
    btn.title = hasSupabaseLib
      ? "Fill SUPABASE_URL and SUPABASE_ANON_KEY in app.js"
      : "Include Supabase CDN script before app.js";
    btn.disabled = true;
    return;
  }

  btn.disabled = false;
  if (cloudEnabled) {
    btn.textContent = "Sign out";
    btn.title = session?.user?.email || "Signed in";
  } else {
    btn.textContent = "Sign in";
    btn.title = "Sign in with Google";
  }
}

async function signInWithGoogle() {
  if (!sb) return;
  await sb.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: window.location.origin + window.location.pathname },
  });
}

async function signOut() {
  if (!sb) return;
  await sb.auth.signOut();
  session = null;
  cloudEnabled = false;
  updateAuthButton();
}

async function loadCloudState() {
  const userId = session?.user?.id;
  if (!userId) return null;

  const { data, error } = await sb
    .from("user_state")
    .select("state_json")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    console.error(error);
    return null;
  }
  return data?.state_json || null;
}

async function saveCloudState(nextState) {
  const userId = session?.user?.id;
  if (!userId) return;

  const { error } = await sb
    .from("user_state")
    .upsert(
      { user_id: userId, state_json: nextState, updated_at: new Date().toISOString() },
      { onConflict: "user_id" }
    );

  if (error) console.error(error);
}

async function loadFromCloudOrMerge() {
  const cloudState = await loadCloudState();
  if (!cloudState) {
    await saveCloudState(state);
    return;
  }

  const localRaw = localStorage.getItem(STORAGE_KEY) || "";
  const cloudRaw = JSON.stringify(cloudState);

  if (!localRaw || localRaw === cloudRaw) {
    state = cloudState;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return;
  }

  const choice = prompt(
    "Cloud data found.\nType:\nC = use Cloud\nL = use Local\n(then press Enter)",
    "C"
  );

  if ((choice || "").trim().toUpperCase() === "L") {
    await saveCloudState(state);
  } else {
    state = cloudState;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }
}

///////////////////////////////
// Tree operations
///////////////////////////////
function getParentId(nodeId) {
  return state.nodes[nodeId]?.parentId ?? null;
}

function detachFromParent(nodeId) {
  const parentId = getParentId(nodeId);
  if (!parentId) return;
  const parent = state.nodes[parentId];
  if (!isContainer(parent)) return;
  parent.children = (parent.children || []).filter((id) => id !== nodeId);
}

function attachToParent(nodeId, parentId, index = null) {
  const parent = state.nodes[parentId];
  if (!isContainer(parent)) return;

  parent.children = parent.children || [];
  if (index === null || index < 0 || index > parent.children.length) parent.children.push(nodeId);
  else parent.children.splice(index, 0, nodeId);

  state.nodes[nodeId].parentId = parentId;
}

function isDescendantNode(possibleDescendantId, possibleAncestorId) {
  const stack = [possibleAncestorId];
  while (stack.length) {
    const id = stack.pop();
    if (id === possibleDescendantId) return true;
    const n = state.nodes[id];
    if (isContainer(n)) for (const c of n.children || []) stack.push(c);
  }
  return false;
}

///////////////////////////////
// Selection + CRUD
///////////////////////////////
function selectNode(id) {
  if (!state.nodes[id]) return;
  state.selectedId = id;
  saveState();
  if (location.hash === "#settings") location.hash = "";
  else render();
}

function createNode(type) {
  const selected = state.nodes[state.selectedId];
  const parentId = isContainer(selected) ? selected.id : (selected?.parentId || "root");

  const id = uid();
  const title =
    type === "folder" ? "New folder" :
    type === "checklist" ? "New checklist" :
    "New dashboard";

  const node =
    type === "folder"
      ? { id, type, title, parentId, children: [] }
      : type === "checklist"
        ? { id, type, title, parentId, items: [] }
        : {
            id,
            type,
            title,
            parentId,
            children: [],
            editMode: false,
            modules: [
              { id: uid(), type: "stats", title: "Stats", span: 12 },
              { id: uid(), type: "completion", title: "Completion", span: 12 },
            ],
          };

  state.nodes[id] = node;

  const parent = state.nodes[parentId];
  if (isContainer(parent)) {
    parent.children = parent.children || [];
    parent.children.push(id);
  }

  state.selectedId = id;
  saveState();
  render();
}

function deleteNodeRecursive(nodeId) {
  const node = state.nodes[nodeId];
  if (!node) return;

  if (isContainer(node)) {
    for (const childId of [...(node.children || [])]) deleteNodeRecursive(childId);
  }
  detachFromParent(nodeId);
  delete state.nodes[nodeId];

  if (state.selectedId === nodeId) state.selectedId = state.nodes["root-dashboard"] ? "root-dashboard" : "root";
}

///////////////////////////////
// Sidebar rendering
///////////////////////////////
function iconFor(node) {
  if (node.type === "folder") return "📁";
  if (node.type === "dashboard") return "📊";
  return "☑️";
}

function renderTreeNode(nodeId, depth = 0) {
  const node = state.nodes[nodeId];
  if (!node) return document.createTextNode("");

  const row = document.createElement("div");
  row.className = "row" + (state.selectedId === nodeId ? " selected" : "");
  row.style.marginLeft = `${depth * 12}px`;

  const draggable = nodeId !== "root";
  if (draggable) row.draggable = true;

  row.addEventListener("dragstart", (e) => {
    row.classList.add("dragging");
    e.dataTransfer.setData("text/plain", nodeId);
    e.dataTransfer.effectAllowed = "move";
  });

  row.addEventListener("dragend", () => {
    row.classList.remove("dragging");
    row.classList.remove("dragOver");
  });

  row.addEventListener("dragover", (e) => {
    e.preventDefault();
    row.classList.add("dragOver");
    e.dataTransfer.dropEffect = "move";
  });

  row.addEventListener("dragleave", () => row.classList.remove("dragOver"));

  row.addEventListener("drop", (e) => {
    e.preventDefault();
    row.classList.remove("dragOver");

    const draggedId = e.dataTransfer.getData("text/plain");
    if (!draggedId || draggedId === nodeId) return;

    const dragged = state.nodes[draggedId];
    const target = state.nodes[nodeId];
    if (!dragged || !target) return;

    if (isContainer(dragged) && isDescendantNode(nodeId, draggedId)) return;

    if (isContainer(target)) {
      if (draggedId === "root") return;
      detachFromParent(draggedId);
      attachToParent(draggedId, nodeId, null);
      state.selectedId = draggedId;
      saveState();
      render();
      return;
    }

    const parentId = getParentId(nodeId);
    const draggedParentId = getParentId(draggedId);
    if (!parentId || parentId !== draggedParentId) return;

    const parent = state.nodes[parentId];
    if (!isContainer(parent)) return;

    const kids = parent.children || [];
    const from = kids.indexOf(draggedId);
    const to = kids.indexOf(nodeId);
    if (from === -1 || to === -1) return;

    kids.splice(from, 1);
    kids.splice(to, 0, draggedId);
    parent.children = kids;

    state.selectedId = draggedId;
    saveState();
    render();
  });

  const icon = document.createElement("span");
  icon.className = "icon";
  icon.textContent = iconFor(node);

  const title = document.createElement("div");
  title.className = "title titleEdit";
  title.contentEditable = "true";
  title.spellcheck = true;
  title.textContent = node.title;

  row.addEventListener("click", () => selectNode(nodeId));
  title.addEventListener("click", (e) => e.stopPropagation());

  let tmr = null;
  const scheduleSaveTitle = () => {
    clearTimeout(tmr);
    tmr = setTimeout(() => saveState(), 250);
  };

  title.addEventListener("input", () => {
    const v = title.textContent.trim();
    if (v) node.title = v;
    scheduleSaveTitle();
    if (state.selectedId === nodeId && getRoute() === "app") renderPanel();
  });

  title.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      title.blur();
    }
  });

  title.addEventListener("blur", () => {
    const v = title.textContent.trim();
    if (v) node.title = v;
    else title.textContent = node.title;
    saveState();
    if (state.selectedId === nodeId && getRoute() === "app") renderPanel();
  });

  const actions = document.createElement("div");
  actions.className = "rowActions";

  const btnDelete = document.createElement("button");
  btnDelete.className = "ghost";
  btnDelete.textContent = "🗑";
  btnDelete.title = "Delete";
  btnDelete.onclick = (e) => {
    e.stopPropagation();
    if (nodeId === "root") return;
    const ok = confirm(`Delete "${node.title}"?${isContainer(node) ? " This will delete everything inside." : ""}`);
    if (!ok) return;
    deleteNodeRecursive(nodeId);
    saveState();
    render();
  };

  actions.append(btnDelete);
  row.append(icon, title, actions);

  const wrapper = document.createElement("div");
  wrapper.appendChild(row);

  if (isContainer(node)) {
    (node.children || []).forEach((childId) => wrapper.appendChild(renderTreeNode(childId, depth + 1)));
  }
  return wrapper;
}

function renderTree() {
  const tree = $("#tree");
  tree.innerHTML = "";
  tree.appendChild(renderTreeNode("root", 0));
}

///////////////////////////////
// Checklist helpers
///////////////////////////////
function sortByOrder(items) {
  return [...items].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}
function childrenOf(cl, parentId) {
  return sortByOrder((cl.items || []).filter((x) => (x.parentId ?? null) === (parentId ?? null)));
}
function findItem(cl, id) {
  return (cl.items || []).find((x) => x.id === id) || null;
}
function descendants(cl, id) {
  const out = [];
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop();
    const kids = (cl.items || []).filter((x) => x.parentId === cur);
    for (const k of kids) {
      out.push(k);
      stack.push(k.id);
    }
  }
  return out;
}
function headingStats(cl, headingId) {
  const kids = descendants(cl, headingId).filter((x) => x.kind === "item");
  const total = kids.length;
  const done = kids.filter((x) => x.done).length;
  const pct = total === 0 ? 0 : Math.round((done / total) * 100);
  return { total, done, pct };
}
function nextOrder(cl, parentId) {
  const sibs = childrenOf(cl, parentId);
  const max = sibs.reduce((m, x) => Math.max(m, x.order ?? 0), -1);
  return max + 1;
}
function normalizeOrders(cl, parentId) {
  const sibs = childrenOf(cl, parentId);
  sibs.forEach((s, idx) => (s.order = idx));
}
function removeSubtree(cl, id) {
  const all = descendants(cl, id).map((x) => x.id);
  all.push(id);
  cl.items = (cl.items || []).filter((x) => !all.includes(x.id));
}
function indentItem(cl, id) {
  const it = findItem(cl, id);
  if (!it) return;
  const sibs = childrenOf(cl, it.parentId ?? null);
  const idx = sibs.findIndex((x) => x.id === id);
  if (idx <= 0) return;
  const newParent = sibs[idx - 1];
  it.parentId = newParent.id;
  it.order = nextOrder(cl, it.parentId);
  normalizeOrders(cl, null);
}
function outdentItem(cl, id) {
  const it = findItem(cl, id);
  if (!it) return;
  const parent = it.parentId ? findItem(cl, it.parentId) : null;
  if (!parent) return;
  const newParentId = parent.parentId ?? null;
  it.parentId = newParentId;
  it.order = (parent.order ?? 0) + 1;
  normalizeOrders(cl, newParentId);
}
function isAncestorItem(cl, possibleAncestorId, possibleDescendantId) {
  let cur = findItem(cl, possibleDescendantId);
  while (cur && cur.parentId) {
    if (cur.parentId === possibleAncestorId) return true;
    cur = findItem(cl, cur.parentId);
  }
  return false;
}
function shouldHideBecauseCollapsed(cl, itemId) {
  let cur = findItem(cl, itemId);
  while (cur && cur.parentId) {
    const p = findItem(cl, cur.parentId);
    if (!p) break;
    if (p.kind === "heading" && p.collapsed) return true;
    cur = p;
  }
  return false;
}
function moveRelativeToTarget(cl, draggedId, targetId, place /* "before"|"after" */) {
  const dragged = findItem(cl, draggedId);
  const target = findItem(cl, targetId);
  if (!dragged || !target) return;
  if (isAncestorItem(cl, draggedId, targetId)) return;

  const newParentId = target.parentId ?? null;
  dragged.parentId = newParentId;

  const sibs = childrenOf(cl, newParentId).filter((x) => x.id !== draggedId);
  const to = sibs.findIndex((x) => x.id === targetId);
  if (to === -1) {
    dragged.order = nextOrder(cl, newParentId);
    return;
  }

  const insertAt = place === "before" ? to : to + 1;
  sibs.splice(insertAt, 0, dragged);
  sibs.forEach((s, idx) => (s.order = idx));
}
function moveIntoHeading(cl, draggedId, headingId) {
  const dragged = findItem(cl, draggedId);
  const heading = findItem(cl, headingId);
  if (!dragged || !heading || heading.kind !== "heading") return;
  if (isAncestorItem(cl, draggedId, headingId)) return;
  dragged.parentId = headingId;
  dragged.order = nextOrder(cl, headingId);
}
function focusEnd(el) {
  el.focus();
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

///////////////////////////////
// Dashboard aggregation
///////////////////////////////
function collectDescendants(containerId) {
  const out = [];
  const stack = [containerId];
  while (stack.length) {
    const id = stack.pop();
    const node = state.nodes[id];
    if (!node) continue;
    if (isContainer(node)) for (const childId of node.children || []) stack.push(childId);
    else out.push(id);
  }
  return out;
}
function collectChecklistIdsUnder(containerId) {
  return collectDescendants(containerId)
    .map((id) => state.nodes[id])
    .filter((n) => n?.type === "checklist")
    .map((n) => n.id);
}
function computeScopeStats(scopeId) {
  const checklistIds = collectChecklistIdsUnder(scopeId);
  let totalItems = 0;
  let doneItems = 0;

  const perChecklist = checklistIds.map((id) => {
    const cl = state.nodes[id];
    const items = (cl.items || []).filter((x) => x.kind === "item");
    const done = items.filter((x) => x.done).length;
    const total = items.length;
    totalItems += total;
    doneItems += done;
    return { id, title: cl.title, total, done };
  });

  return { checklistIds, totalItems, doneItems, perChecklist };
}

///////////////////////////////
// Dashboard modules
///////////////////////////////
function ensureDashboardModules(d) {
  if (!Array.isArray(d.modules)) d.modules = [];
  for (const m of d.modules) if (!m.span) m.span = 12;
}
function addDashboardModule(dashboardId, type) {
  const d = state.nodes[dashboardId];
  ensureDashboardModules(d);
  const niceTitle =
    type === "stats" ? "Stats" :
    type === "completion" ? "Completion" :
    type === "table" ? "By checklist" :
    type === "pie" ? "Done vs Remaining" :
    "Module";

  d.modules.push({ id: uid(), type, title: niceTitle, span: 12 });
  saveState();
  render();
}

///////////////////////////////
// Render: Dashboard
///////////////////////////////
function renderDashboard(panelEl, scopeId) {
  const d = state.nodes[scopeId];
  ensureDashboardModules(d);

  const scopeStats = computeScopeStats(scopeId);
  const pct = scopeStats.totalItems === 0 ? 0 : Math.round((scopeStats.doneItems / scopeStats.totalItems) * 100);
  const editMode = !!d.editMode;

  panelEl.innerHTML = `
    <div class="pageHeader">
      <input class="titleInput" id="dashTitle" value="${escapeAttr(d.title)}" />
      <button id="toggleEdit">${editMode ? "Done" : "Edit layout"}</button>
    </div>
    <div class="metaLine">
      <span>${editMode ? "Edit mode: drag, resize, add/remove modules" : "View mode: clean layout"}</span>
    </div>

    <div class="toolbar" style="${editMode ? "" : "display:none;"}">
      <button id="modStats">+ Stats</button>
      <button id="modCompletion">+ Completion</button>
      <button id="modPie">+ Pie</button>
      <button id="modTable">+ Table</button>
    </div>

    <div class="modGrid" id="modGrid"></div>
  `;

  $("#dashTitle").addEventListener("input", (e) => {
    d.title = e.target.value;
    saveState();
  });

  $("#toggleEdit").onclick = () => {
    d.editMode = !d.editMode;
    saveState();
    render();
  };

  if (editMode) {
    $("#modStats").onclick = () => addDashboardModule(scopeId, "stats");
    $("#modCompletion").onclick = () => addDashboardModule(scopeId, "completion");
    $("#modPie").onclick = () => addDashboardModule(scopeId, "pie");
    $("#modTable").onclick = () => addDashboardModule(scopeId, "table");
  }

  const grid = $("#modGrid");
  let draggingModId = null;

  function renderModule(mod) {
    const wrap = document.createElement("div");
    wrap.className = "mod";
    wrap.dataset.modId = mod.id;
    wrap.style.gridColumn = `span ${Math.max(3, Math.min(12, mod.span || 12))}`;

    const header = document.createElement("div");
    header.className = "modHeader";

    const title = document.createElement("div");
    title.className = "modTitle";
    title.textContent = mod.title;

    const tools = document.createElement("div");
    tools.className = "modTools";

    if (editMode) {
      const handle = document.createElement("div");
      handle.className = "modHandle";
      handle.textContent = "⋮⋮";
      handle.title = "Drag to reorder";
      handle.draggable = true;

      handle.addEventListener("dragstart", (e) => {
        draggingModId = mod.id;
        e.dataTransfer.setData("text/plain", mod.id);
        e.dataTransfer.effectAllowed = "move";
      });

      handle.addEventListener("dragend", () => {
        draggingModId = null;
        wrap.classList.remove("dragOver");
      });

      wrap.addEventListener("dragover", (e) => {
        if (!draggingModId) return;
        e.preventDefault();
        wrap.classList.add("dragOver");
      });

      wrap.addEventListener("dragleave", () => wrap.classList.remove("dragOver"));

      wrap.addEventListener("drop", (e) => {
        e.preventDefault();
        wrap.classList.remove("dragOver");
        const draggedId = e.dataTransfer.getData("text/plain");
        if (!draggedId || draggedId === mod.id) return;

        const mods = d.modules;
        const from = mods.findIndex((m) => m.id === draggedId);
        const to = mods.findIndex((m) => m.id === mod.id);
        if (from === -1 || to === -1) return;

        const [moved] = mods.splice(from, 1);
        mods.splice(to, 0, moved);

        saveState();
        render();
      });

      const btnSmaller = document.createElement("button");
      btnSmaller.className = "ghost";
      btnSmaller.textContent = "−";
      btnSmaller.title = "Narrower";
      btnSmaller.onclick = () => {
        mod.span = Math.max(3, (mod.span || 12) - 3);
        saveState();
        render();
      };

      const btnBigger = document.createElement("button");
      btnBigger.className = "ghost";
      btnBigger.textContent = "+";
      btnBigger.title = "Wider";
      btnBigger.onclick = () => {
        mod.span = Math.min(12, (mod.span || 12) + 3);
        saveState();
        render();
      };

      const del = document.createElement("button");
      del.className = "ghost";
      del.textContent = "🗑";
      del.title = "Remove module";
      del.onclick = () => {
        d.modules = d.modules.filter((m) => m.id !== mod.id);
        saveState();
        render();
      };

      tools.append(handle, btnSmaller, btnBigger, del);
    }

    header.append(title, tools);
    wrap.appendChild(header);

    const content = document.createElement("div");

    if (mod.type === "stats") {
      content.innerHTML = `
        <div class="cards">
          <div class="card"><div class="cardKicker">Checklists</div><div class="cardValue">${scopeStats.checklistIds.length}</div></div>
          <div class="card"><div class="cardKicker">Items</div><div class="cardValue">${scopeStats.totalItems}</div></div>
          <div class="card"><div class="cardKicker">Done</div><div class="cardValue">${scopeStats.doneItems}</div></div>
        </div>
      `;
    }

    if (mod.type === "completion") {
      content.innerHTML = `
        <div style="font-weight:800;margin-bottom:8px;">Completion</div>
        <div class="barWrap">
          <div class="bar" style="width:${pct}%"></div>
          <div class="barLabel">${pct}%</div>
        </div>
      `;
    }

    if (mod.type === "table") {
      content.innerHTML = `
        <div style="font-weight:800;margin-bottom:8px;">By checklist</div>
        <div class="table">
          <div class="tHead"><div>Name</div><div>Done</div><div>Total</div></div>
          ${scopeStats.perChecklist
            .map(
              (r) => `
            <div class="tRow">
              <div>${escapeHtml(r.title)}</div>
              <div>${r.done}</div>
              <div>${r.total}</div>
            </div>
          `
            )
            .join("")}
        </div>
      `;
    }

    if (mod.type === "pie") {
      const done = scopeStats.doneItems;
      const rem = Math.max(0, scopeStats.totalItems - scopeStats.doneItems);

      const canvas = document.createElement("canvas");
      canvas.width = 520;
      canvas.height = 220;
      canvas.style.width = "100%";

      setTimeout(() => {
        const ctx = canvas.getContext("2d");
        const cx = 110,
          cy = 110,
          r = 85;
        const total = done + rem || 1;
        const doneAng = (done / total) * Math.PI * 2;

        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.lineWidth = 26;

        ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--border");
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--accent");
        ctx.beginPath();
        ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + doneAng);
        ctx.stroke();

        ctx.fillStyle = getComputedStyle(document.body).color;
        ctx.font = "700 16px system-ui";
        ctx.fillText("Done vs Remaining", 230, 50);

        ctx.font = "14px system-ui";
        ctx.fillText(`Done: ${done}`, 230, 90);
        ctx.fillText(`Remaining: ${rem}`, 230, 115);
        ctx.fillText(`Total: ${done + rem}`, 230, 140);
      }, 0);

      const wrap2 = document.createElement("div");
      wrap2.style.display = "flex";
      wrap2.style.gap = "18px";
      wrap2.style.alignItems = "center";
      wrap2.appendChild(canvas);
      content.appendChild(wrap2);
    }

    if (editMode) {
      const info = document.createElement("div");
      info.className = "metaLine";
      info.style.marginTop = "10px";
      info.textContent = `Module type: ${mod.type} • span: ${mod.span || 12}/12`;
      content.appendChild(info);
    }

    wrap.appendChild(content);
    return wrap;
  }

  grid.innerHTML = "";
  for (const mod of d.modules) grid.appendChild(renderModule(mod));
}

///////////////////////////////
// Render: Settings page
///////////////////////////////
function renderSettingsPage(panelEl) {
  panelEl.innerHTML = `
    <div class="pageHeader">
      <div>
        <div style="font-size:28px;font-weight:900;line-height:1.1;">Settings</div>
        <div class="metaLine">Separate page (not part of the tree)</div>
      </div>
      <button id="backToApp">Back</button>
    </div>

    <div class="settingsCard">
      <div style="font-weight:900;">Appearance</div>

      <div class="settingsRow">
        <label>Theme</label>
        <select id="themeSel">
          <option value="ocean">Ocean (dark)</option>
          <option value="light">Light</option>
          <option value="grape">Grape (dark)</option>
        </select>
      </div>

      <div class="metaLine" style="margin-top:12px;">
        Theme updates CSS variables across the app.
      </div>

      <div class="settingsRow">
        <label>Account</label>
        <div style="flex:1; color: var(--muted); font-size: 12px;">
          ${cloudEnabled ? `Signed in as <b>${escapeHtml(session?.user?.email || "user")}</b>` : "Not signed in (guest mode)"}
        </div>
      </div>
    </div>
  `;

  $("#backToApp").onclick = () => {
    location.hash = "";
  };

  const sel = $("#themeSel");
  sel.value = state.settings.theme || "ocean";
  sel.onchange = () => {
    state.settings.theme = sel.value;
    applyTheme(state.settings.theme);
    saveState();
    render();
  };
}

///////////////////////////////
// Render: Checklist
///////////////////////////////
function renderChecklist(panelEl, checklistId) {
  const cl = state.nodes[checklistId];
  if (!Array.isArray(cl.items)) cl.items = [];

  let saveTimer = null;
  const scheduleSave = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveState(), 250);
  };

  const commitAndRender = () => {
    saveState();
    render();
  };

  panelEl.innerHTML = `
    <div class="pageHeader">
      <input class="titleInput" id="clTitle" value="${escapeAttr(cl.title)}" />
      <button class="ghost" id="hintBtn" title="Shortcuts">⌨️</button>
    </div>

    <div class="metaLine">
      <span>Enter = new item • Tab = indent • Shift+Tab = outdent • Drag handle = move • Drop middle on heading = nest</span>
    </div>

    <div class="toolbar">
      <button id="addHeading">+ Heading</button>
      <button id="addItem">+ Item</button>
    </div>

    <div class="clList" id="clList"></div>
  `;

  $("#clTitle").addEventListener("input", (e) => {
    cl.title = e.target.value;
    scheduleSave();
  });

  function addNode(kind, parentId = null, afterOrder = null) {
    const createdAt = Date.now();
    const order = afterOrder === null ? nextOrder(cl, parentId) : afterOrder;

    const node = {
      id: uid(),
      kind,
      text: kind === "heading" ? "Heading" : "New item",
      parentId,
      order,
      createdAt,
      done: false,
      doneAt: null,
      priority: "none",
      collapsed: false,
    };

    cl.items.push(node);
    normalizeOrders(cl, parentId);
    commitAndRender();

    setTimeout(() => {
      const el = document.querySelector(`[data-item-id="${node.id}"] .clTextEdit`);
      if (el) focusEnd(el);
    }, 0);
  }

  $("#addHeading").onclick = () => addNode("heading", null);
  $("#addItem").onclick = () => addNode("item", null);

  const listEl = $("#clList");
  let draggingId = null;

  function renderLevel(parentId, depth) {
    const items = childrenOf(cl, parentId);

    for (const it of items) {
      if (shouldHideBecauseCollapsed(cl, it.id)) continue;

      const row = document.createElement("div");
      row.className = "clRow" + (it.done ? " clDone" : "") + (it.kind === "heading" ? " clHeading" : "");
      row.dataset.itemId = it.id;
      row.style.marginLeft = `${depth * 18}px`;

      const insertLine = document.createElement("div");
      insertLine.className = "insertLine";
      row.appendChild(insertLine);

      const left = document.createElement("div");
      left.className = "clLeft";

      const dragHandle = document.createElement("div");
      dragHandle.className = "dragHandle";
      dragHandle.title = "Drag to move";
      dragHandle.textContent = "⋮⋮";
      dragHandle.draggable = true;

      dragHandle.addEventListener("dragstart", (e) => {
        draggingId = it.id;
        row.classList.add("dragging");
        e.dataTransfer.setData("text/plain", it.id);
        e.dataTransfer.effectAllowed = "move";
      });

      dragHandle.addEventListener("dragend", () => {
        draggingId = null;
        row.classList.remove("dragging");
        row.classList.remove("showLineTop");
        row.classList.remove("showLineBottom");
      });

      left.appendChild(dragHandle);

      if (it.kind === "heading") {
        const chev = document.createElement("div");
        chev.className = "chev";
        chev.title = it.collapsed ? "Expand" : "Collapse";
        chev.textContent = it.collapsed ? "▸" : "▾";
        chev.onclick = (e) => {
          e.stopPropagation();
          it.collapsed = !it.collapsed;
          commitAndRender();
        };
        left.appendChild(chev);
      } else {
        const spacer = document.createElement("div");
        spacer.style.width = "28px";
        spacer.style.height = "28px";
        left.appendChild(spacer);
      }

      const main = document.createElement("div");
      main.className = "clMain";

      const text = document.createElement("div");
      text.className = "clTextEdit";
      text.contentEditable = "true";
      text.spellcheck = true;
      text.textContent = it.text || "";

      text.addEventListener("input", () => {
        it.text = text.textContent;
        scheduleSave();
      });

      text.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          const parentId2 = it.parentId ?? null;
          const afterOrder = (it.order ?? 0) + 1;
          addNode("item", parentId2, afterOrder);
          return;
        }
        if (e.key === "Tab") {
          e.preventDefault();
          if (e.shiftKey) outdentItem(cl, it.id);
          else indentItem(cl, it.id);
          commitAndRender();
          return;
        }
      });

      text.addEventListener("blur", () => {
        const v = text.textContent.trim();
        if (v) it.text = v;
        else text.textContent = it.text || "";
        saveState();
      });

      main.appendChild(text);

      const sub = document.createElement("div");
      sub.className = "clSub";

      if (it.kind === "heading") {
        const s = headingStats(cl, it.id);
        sub.innerHTML = `<span>${s.pct}% done</span><span>•</span><span>${s.done}/${s.total} items</span>`;
      } else {
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = !!it.done;
        cb.addEventListener("change", () => {
          it.done = cb.checked;
          it.doneAt = it.done ? Date.now() : null;
          commitAndRender();
        });

        const pr = document.createElement("select");
        pr.className = "priority";
        pr.innerHTML = `
          <option value="none">Priority: none</option>
          <option value="low">Priority: low</option>
          <option value="med">Priority: medium</option>
          <option value="high">Priority: high</option>
        `;
        pr.value = it.priority || "none";
        pr.addEventListener("change", () => {
          it.priority = pr.value;
          scheduleSave();
        });

        const created = it.createdAt ? new Date(it.createdAt).toLocaleString() : "";
        const doneAt = it.doneAt ? new Date(it.doneAt).toLocaleString() : "";

        const meta = document.createElement("span");
        meta.textContent = it.done ? `Added: ${created} • Done: ${doneAt || "—"}` : `Added: ${created}`;

        sub.append(cb, pr, meta);
      }

      main.appendChild(sub);

      const actions = document.createElement("div");
      actions.className = "clActions";

      const btnDel = document.createElement("button");
      btnDel.className = "smallBtn";
      btnDel.textContent = "🗑";
      btnDel.title = "Delete (removes nested too)";
      btnDel.onclick = () => {
        const ok = confirm(`Delete "${(it.text || "").slice(0, 60)}"? This deletes anything nested under it.`);
        if (!ok) return;
        removeSubtree(cl, it.id);
        commitAndRender();
      };

      actions.appendChild(btnDel);

      row.addEventListener("dragover", (e) => {
        if (!draggingId) return;
        e.preventDefault();
        if (draggingId === it.id) return;
        if (isAncestorItem(cl, draggingId, it.id)) return;

        const r = row.getBoundingClientRect();
        const y = e.clientY - r.top;
        const topZone = r.height * 0.33;
        const bottomZone = r.height * 0.66;

        row.classList.remove("showLineTop", "showLineBottom");

        if (it.kind === "heading" && y > topZone && y < bottomZone) {
          // middle => nest
        } else if (y <= topZone) {
          row.classList.add("showLineTop");
        } else {
          row.classList.add("showLineBottom");
        }
      });

      row.addEventListener("dragleave", () => {
        row.classList.remove("showLineTop", "showLineBottom");
      });

      row.addEventListener("drop", (e) => {
        e.preventDefault();
        row.classList.remove("showLineTop", "showLineBottom");

        const draggedId = e.dataTransfer.getData("text/plain");
        if (!draggedId || draggedId === it.id) return;
        if (isAncestorItem(cl, draggedId, it.id)) return;

        const r = row.getBoundingClientRect();
        const y = e.clientY - r.top;
        const topZone = r.height * 0.33;
        const bottomZone = r.height * 0.66;

        if (it.kind === "heading" && y > topZone && y < bottomZone) {
          moveIntoHeading(cl, draggedId, it.id);
          commitAndRender();
          return;
        }

        const place = y <= topZone ? "before" : "after";
        moveRelativeToTarget(cl, draggedId, it.id, place);
        commitAndRender();
      });

      row.append(left, main, actions);
      listEl.appendChild(row);

      if (!(it.kind === "heading" && it.collapsed)) {
        renderLevel(it.id, depth + 1);
      }
    }
  }

  listEl.innerHTML = "";
  renderLevel(null, 0);
}

///////////////////////////////
// Render: main panel + app
///////////////////////////////
function renderPanel() {
  const panel = $("#panel");
  panel.innerHTML = "";

  const selected = state.nodes[state.selectedId];
  if (!selected) {
    panel.textContent = "Select something";
    return;
  }

  if (selected.type === "dashboard") return renderDashboard(panel, selected.id);
  if (selected.type === "checklist") return renderChecklist(panel, selected.id);

  panel.innerHTML = `
    <h1>${escapeHtml(selected.title)}</h1>
    <p>This is a folder. Drag items into it, or create a dashboard inside to summarize contents.</p>
  `;
}

function render() {
  renderTree();
  const panel = $("#panel");
  const route = getRoute();
  if (route === "settings") renderSettingsPage(panel);
  else renderPanel();
}

///////////////////////////////
// Wiring buttons + init
///////////////////////////////
function wireUI() {
  $("#btnNewFolder").onclick = () => createNode("folder");
  $("#btnNewChecklist").onclick = () => createNode("checklist");
  $("#btnNewDashboard").onclick = () => createNode("dashboard");

  $("#btnSettings").onclick = () => {
    location.hash = "#settings";
  };

  $("#btnAuth").onclick = async () => {
    if (!sb) return;
    if (cloudEnabled) await signOut();
    else await signInWithGoogle();
  };

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Delete") return;
    if (getRoute() === "settings") return;

    const id = state.selectedId;
    if (!id || id === "root") return;

    const node = state.nodes[id];
    if (!node) return;

    const ok = confirm(`Delete "${node.title}"?${isContainer(node) ? " This will delete everything inside." : ""}`);
    if (!ok) return;

    deleteNodeRecursive(id);
    saveState();
    render();
  });
}

(async function init() {
  applyTheme(state.settings.theme);
  wireUI();

  await refreshSession();

  if (sb) {
    sb.auth.onAuthStateChange(async (_event, newSession) => {
      session = newSession;
      cloudEnabled = !!session;
      updateAuthButton();
      if (cloudEnabled) {
        await loadFromCloudOrMerge();
      }
      render();
    });

    if (cloudEnabled) {
      await loadFromCloudOrMerge();
    }
  }

  render();
})();

/*
SUPABASE TABLE + RLS (run in Supabase SQL editor):

create table if not exists public.user_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  state_json jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.user_state enable row level security;

create policy "Users can read own state"
on public.user_state for select
using (auth.uid() = user_id);

create policy "Users can insert own state"
on public.user_state for insert
with check (auth.uid() = user_id);

create policy "Users can update own state"
on public.user_state for update
using (auth.uid() = user_id)
with check (auth.uid() = user_id);
*/