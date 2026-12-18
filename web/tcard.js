// T-card (Traveler Card) 시험판 — 업무일지와 같은 로그인/DB, 나중에 업무일지 앱에 합칠 예정
// 양식(공정 목록)은 코드가 아니라 DB(tc_templates)에 있음
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import { confirmDialog } from "./annotate.js";

/* ================= 도구 ================= */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const view = $("#view");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = (n) => String(n).padStart(2, "0");
const localDT = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const nowDT = () => localDT(new Date());
const toNum = (v) => (v === "" || v == null || isNaN(Number(v)) ? null : Number(v));
const clone = (o) => JSON.parse(JSON.stringify(o));
const pct = (a, b) => (a == null || !b ? "" : (Math.round((a / b) * 1000) / 10).toFixed(1) + "%");
const sum = (arr) => { const v = arr.filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) : null; };
function dur(a, b) {
  if (!a || !b) return "";
  const m = Math.round((new Date(b) - new Date(a)) / 60000);
  if (isNaN(m)) return "";
  if (m < 0) return "⚠ 시간 확인";
  if (m < 1) return "방금";
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  return (d ? d + "일 " : "") + (h ? h + "시간 " : "") + (d ? "" : mm + "분");
}
function toast(msg, ms = 2200) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
}
// 선택지 여러 개 팝업 → 고른 값(없으면 null)
function choose({ title, message = "", options }) {
  return new Promise((resolve) => {
    const m = document.createElement("div"); m.className = "ann-modal dlg-modal";
    m.innerHTML = `<div class="dlg"><h3></h3><p></p><div class="dlg-btns col"></div></div>`;
    $("h3", m).textContent = title; $("p", m).textContent = message;
    for (const o of options) {
      const b = document.createElement("button"); b.className = "btn " + (o.cls || ""); b.textContent = o.label; b.dataset.v = o.value;
      $(".dlg-btns", m).appendChild(b);
    }
    document.body.appendChild(m);
    const end = (v) => { document.removeEventListener("keydown", key, true); m.remove(); resolve(v); };
    const key = (e) => { if (e.key === "Escape") { e.stopPropagation(); end(null); } };
    document.addEventListener("keydown", key, true);
    m.onclick = (e) => { if (e.target === m) end(null); else if (e.target.dataset.v != null) end(e.target.dataset.v); };
  });
}

/* ================= 계산 ================= */
const newRow = (cv = {}) => ({ in_at: "", out_at: "", in_edit: false, out_edit: false, worker: "", in_qty: null, out_qty: null, mg: "", cv });
const condDefaults = (conds) => Object.fromEntries((conds || []).filter((c) => c.def).map((c) => [c.name, c.def]));
const stepFromTpl = (s) => ({ name: s.name, conds: clone(s.conds || []), rows: [newRow(condDefaults(s.conds))] });
const structOf = (steps) => steps.map((s) => ({ name: s.name, conds: (s.conds || []).map((c) => ({ name: c.name, unit: c.unit || "", def: c.def || "" })) }));

function stepOut(lot, i) { return sum(lot.steps[i].rows.map((r) => r.out_qty)); }
// 앞 공정 Out 합계 (없으면 그보다 앞 공정)
function autoIn(lot, i) {
  for (let k = i - 1; k >= 0; k--) { const o = stepOut(lot, k); if (o != null) return o; }
  return null;
}
const effIn = (lot, i, j) => lot.steps[i].rows[j].in_qty ?? (j === 0 ? autoIn(lot, i) : null);
function stepIn(lot, i) { return sum(lot.steps[i].rows.map((_, j) => effIn(lot, i, j))); }
function stepState(s) {
  const rs = s.rows;
  if (rs.length && rs.every((r) => r.out_at)) return "done";
  if (rs.some((r) => r.in_at || r.out_at || r.out_qty != null)) return "run";
  return "wait";
}
const STATE_TAG = { done: `<span class="tag done">완료</span>`, run: `<span class="tag">진행</span>`, wait: `<span class="tag hold">대기</span>` };
function lotSummary(lot) {
  const st = lot.steps;
  const firstIn = st.length ? stepIn(lot, 0) : null;
  let lastOut = null, lastOutName = "";
  // 누적 수율: 모든 행의 Out Q'ty가 들어간 마지막 공정 기준 (나눠 투입 중인 공정은 빼고)
  st.forEach((s, i) => { if (s.rows.length && s.rows.every((r) => r.out_qty != null)) { lastOut = stepOut(lot, i); lastOutName = s.name; } });
  const ins = st.flatMap((s) => s.rows.map((r) => r.in_at)).filter(Boolean).sort();
  const outs = st.flatMap((s) => s.rows.map((r) => r.out_at)).filter(Boolean).sort();
  const curIdx = st.findIndex((s) => stepState(s) !== "done");
  const cur = curIdx < 0 ? null : st[curIdx];
  const running = cur && cur.rows.find((r) => r.in_at && !r.out_at);
  return {
    firstIn, lastOut, lastOutName, yield: pct(lastOut, firstIn),
    start: ins[0] || "", end: curIdx < 0 ? outs[outs.length - 1] || "" : "",
    curIdx, cur, running, done: st.filter((s) => stepState(s) === "done").length,
  };
}
const lotName = (l) => (l.lot_no || "LOT") + (l.lot_seq ? "-" + l.lot_seq : "");
const fmtDT = (s) => (s ? s.slice(5, 16).replace("-", "/").replace("T", " ") : "");

/* ================= 시작 ================= */
let sb, user;
let lot = null;          // 지금 열린 LOT
let editMode = false, editBase = null;
let saveTimer = null, saving = false, retryTimer = null;
let tickTimer = null;

async function init() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) { view.innerHTML = `<div class="card alert">config.js 설정이 필요해요</div>`; return; }
  sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data } = await sb.auth.getSession();
  user = data.session?.user || null;
  sb.auth.onAuthStateChange((_e, s) => { const was = user?.id; user = s?.user || null; if (was !== user?.id) route(); });
  window.addEventListener("hashchange", route);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushSave(); });
  window.addEventListener("online", () => { if (lot && localDirty(lot.id)) flushSave(); });
  route();
}

async function route() {
  await flushSave();
  clearInterval(tickTimer);
  lot = null; editMode = false;
  setSave("");
  const [path, qs] = (location.hash.slice(1) || "/").split("?");
  const q = new URLSearchParams(qs || "");
  if (!user) { $("#tabs").hidden = true; return renderLogin(); }
  $("#tabs").hidden = false;
  const tab = { "/": "home", "/lot": "home", "/new": "new", "/templates": "templates", "/tpl": "templates" }[path] || "home";
  $$("#tabs a").forEach((a) => a.classList.toggle("on", a.dataset.tab === tab));
  document.body.classList.add("loading");
  try {
    if (path === "/new") await renderNew();
    else if (path === "/lot") await renderLot(q.get("id"));
    else if (path === "/templates") await renderTemplates();
    else if (path === "/tpl") await renderTpl(q.get("id"));
    else await renderHome();
  } catch (e) {
    console.error(e);
    view.innerHTML = `<div class="card alert"><h2>불러오기 실패</h2><p>${esc(e.message || e)}</p>
      <p class="muted">T-card 표가 아직 없으면 Supabase에서 T-card SQL을 먼저 실행해야 해요.</p></div>`;
  } finally { document.body.classList.remove("loading"); }
  window.scrollTo(0, 0);
}

function renderLogin() {
  $("#pageTitle").textContent = "T-card";
  view.innerHTML = `<div class="card"><h2>로그인</h2><p class="muted">업무일지와 같은 계정이에요.</p>
    <label>이메일</label><input id="em" type="email" autocomplete="username">
    <label>비밀번호</label><input id="pw" type="password" autocomplete="current-password">
    <button class="btn primary block" style="margin-top:14px" id="login">로그인</button><p class="muted" id="msg"></p></div>`;
  $("#login").onclick = async () => {
    const { error } = await sb.auth.signInWithPassword({ email: $("#em").value.trim(), password: $("#pw").value });
    $("#msg").textContent = error ? "로그인 실패: " + error.message : "";
  };
}

/* ================= LOT 목록 ================= */
async function renderHome() {
  $("#pageTitle").textContent = "T-card";
  const { data, error } = await sb.from("tc_lots").select("*").order("updated_at", { ascending: false });
  if (error) throw error;
  const lots = (data || []).map((l) => (localDirty(l.id) ? { ...l, ...localGet(l.id) } : l));
  const open = lots.filter((l) => l.status !== "closed"), closed = lots.filter((l) => l.status === "closed");
  const card = (l) => {
    const s = lotSummary(l);
    const now = s.cur ? `${s.curIdx + 1}. ${esc(s.cur.name)}` : "전 공정 완료";
    const run = s.running ? ` · ⏱ ${dur(s.running.in_at, nowDT()) || "방금"}` : "";
    return `<a class="card tc-lot" href="#/lot?id=${l.id}">
      <div class="row between"><b class="tc-lotno">${esc(lotName(l))}</b>${l.status === "closed" ? `<span class="tag done">마감</span>` : s.running ? `<span class="tag">진행 중</span>` : `<span class="tag hold">대기</span>`}</div>
      <div class="muted">${esc(l.template_name)}${l.device ? " · " + esc(l.device) : ""}${l.remark ? " · " + esc(l.remark) : ""}</div>
      <div class="tc-bar"><i style="width:${l.steps.length ? (s.done / l.steps.length) * 100 : 0}%"></i></div>
      <div class="row between tc-lotfoot"><span>${l.status === "closed" ? "마감 " + fmtDT(l.closed_at ? localDT(new Date(l.closed_at)) : "") : now + run}</span>
        <span>${s.firstIn != null ? `투입 ${s.firstIn}` : ""}${s.lastOut != null ? ` → ${s.lastOut} · <b>${s.yield}</b>` : ""}</span></div></a>`;
  };
  view.innerHTML = `
    <div class="card tc-beta">🧪 시험판이에요. 써 보면서 고칠 점을 알려주세요. 나중에 업무일지 앱에 합칠 거예요.</div>
    <h3 class="tc-sec">진행 중 <span class="muted">${open.length}</span></h3>
    ${open.map(card).join("") || `<div class="card muted center">진행 중인 LOT이 없어요. 아래 ＋ 로 만들어요.</div>`}
    ${closed.length ? `<h3 class="tc-sec">마감 <span class="muted">${closed.length}</span></h3>${closed.slice(0, 30).map(card).join("")}` : ""}`;
}

/* ================= 새 LOT ================= */
async function loadTemplates() {
  const { data, error } = await sb.from("tc_templates").select("*").order("sort").order("created_at");
  if (error) throw error;
  return data || [];
}
async function renderNew() {
  $("#pageTitle").textContent = "새 LOT";
  const tpls = await loadTemplates();
  if (!tpls.length) {
    view.innerHTML = `<div class="card"><h2>양식이 없어요</h2><p class="muted">양식 탭에서 먼저 만들거나, 양식 SQL을 실행해 주세요.</p>
      <a class="btn primary block" href="#/templates">양식으로 가기</a></div>`;
    return;
  }
  const last = JSON.parse(localStorage.getItem("tc_last") || "{}");
  const lastTpl = tpls.find((t) => t.id === last.template_id) || tpls[0];
  view.innerHTML = `<div class="card">
    <label>양식</label><select id="n_tpl">${tpls.map((t) => `<option value="${t.id}" ${t.id === lastTpl.id ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select>
    <div class="tc-grid2">
      <div><label>LOT No.</label><input id="n_no" type="text" value="${esc(last.lot_no || "")}" placeholder="예: SPS2606"></div>
      <div><label>번호</label><input id="n_seq" type="text" inputmode="numeric" placeholder="예: 2"></div>
      <div><label>Device</label><input id="n_dev" type="text"></div>
      <div><label>Remark</label><input id="n_rem" type="text" placeholder="예: 1차"></div>
    </div>
    <label>투입 수량 (첫 공정 In Q'ty)</label><input id="n_qty" type="text" inputmode="numeric" placeholder="예: 100">
    <p class="muted" id="n_steps"></p>
    <button class="btn primary block" id="n_go" style="margin-top:8px">LOT 만들기</button></div>`;
  const syncTpl = () => {
    const t = tpls.find((x) => x.id === $("#n_tpl").value);
    $("#n_dev").value = t.device || "";
    $("#n_steps").textContent = `공정 ${t.steps.length}개: ` + t.steps.map((s) => s.name).join(" → ");
  };
  $("#n_tpl").onchange = syncTpl; syncTpl();
  $("#n_go").onclick = async () => {
    const t = tpls.find((x) => x.id === $("#n_tpl").value);
    const lot_no = $("#n_no").value.trim(), lot_seq = $("#n_seq").value.trim();
    if (!lot_no) { toast("LOT No.를 넣어주세요"); $("#n_no").focus(); return; }
    const steps = t.steps.map(stepFromTpl);
    if (steps[0]) steps[0].rows[0].in_qty = toNum($("#n_qty").value);
    $("#n_go").disabled = true;
    const { data, error } = await sb.from("tc_lots").insert({
      template_id: t.id, template_name: t.name, product: t.product, lot_no, lot_seq,
      device: $("#n_dev").value.trim(), remark: $("#n_rem").value.trim(), steps,
    }).select().single();
    if (error) { $("#n_go").disabled = false; toast("만들기 실패: " + error.message, 4000); return; }
    localStorage.setItem("tc_last", JSON.stringify({ template_id: t.id, lot_no }));
    location.hash = "#/lot?id=" + data.id;
  };
}

/* ================= 저장 (임시 기록) ================= */
// 입력할 때마다 폰에 먼저 저장(인터넷 끊겨도 유지) → 잠시 뒤 서버에 저장
const LKEY = (id) => "tc_lot_" + id;
const localGet = (id) => { try { return JSON.parse(localStorage.getItem(LKEY(id)))?.data || null; } catch { return null; } };
const localDirty = (id) => { try { return !!JSON.parse(localStorage.getItem(LKEY(id)))?.dirty; } catch { return false; } };
const PICK = ["lot_no", "lot_seq", "device", "remark", "steps", "note", "status", "closed_at", "updated_at"];
const pick = (l) => Object.fromEntries(PICK.map((k) => [k, l[k]]));
function setSave(s) { $("#saveState").textContent = s; }
function changed() {
  if (!lot) return;
  lot.updated_at = new Date().toISOString();
  localStorage.setItem(LKEY(lot.id), JSON.stringify({ dirty: true, data: pick(lot) }));
  setSave("저장 중…");
  clearTimeout(saveTimer); saveTimer = setTimeout(flushSave, 700);
}
async function flushSave() {
  clearTimeout(saveTimer);
  if (!lot || saving || !localDirty(lot.id)) return;
  saving = true;
  const id = lot.id, data = pick(lot);
  let error;
  try { ({ error } = await sb.from("tc_lots").update(data).eq("id", id)); } catch (e) { error = e; }
  saving = false;
  if (error) {
    setSave("⚠ 폰에만 저장됨");
    clearTimeout(retryTimer); retryTimer = setTimeout(flushSave, 10000);
    return;
  }
  // 저장하는 사이 또 바뀌었으면 다시
  const cur = JSON.parse(localStorage.getItem(LKEY(id)) || "{}");
  if (cur.data?.updated_at === data.updated_at) localStorage.setItem(LKEY(id), JSON.stringify({ dirty: false, data }));
  else if (lot?.id === id) { saveTimer = setTimeout(flushSave, 300); }
  if (lot?.id === id) setSave("✓ 저장됨");
}

/* ================= LOT 카드 ================= */
async function renderLot(id) {
  const { data, error } = await sb.from("tc_lots").select("*").eq("id", id).single();
  if (error || !data) throw error || new Error("LOT을 찾을 수 없어요");
  lot = data;
  if (localDirty(id)) { Object.assign(lot, localGet(id)); setTimeout(flushSave, 100); }
  for (const s of lot.steps) { s.conds ||= []; s.rows ||= [newRow()]; for (const r of s.rows) r.cv ||= {}; }
  $("#pageTitle").textContent = lotName(lot);
  drawLot();
  tickTimer = setInterval(() => { if (lot) refreshCalc(); }, 30000);
}

const locked = () => lot.status === "closed";
function timeCell(i, j, which) {
  const r = lot.steps[i].rows[j];
  const v = r[which + "_at"], ed = r[which + "_edit"];
  const dis = locked() ? "disabled" : "";
  if (v) return `<input type="datetime-local" class="tc-dt" data-f="${which}_at" value="${esc(v)}" ${dis}>${ed ? `<span class="tc-ed" title="직접 입력한 시각">✎</span>` : ""}`;
  if (locked()) return `<span class="muted">—</span>`;
  if (which === "out" && !r.in_at) return `<span class="muted tc-wait">시작 전</span><button class="btn small tc-man" data-a="man" data-w="out" title="시각 직접 입력">✎</button>`;
  return which === "in"
    ? `<button class="btn small primary tc-go" data-a="start">▶ 시작</button><button class="btn small tc-man" data-a="man" data-w="in" title="시각 직접 입력">✎</button>`
    : `<button class="btn small tc-stop" data-a="stop">■ 완료</button><button class="btn small tc-man" data-a="man" data-w="out" title="시각 직접 입력">✎</button>`;
}
function rowHtml(i, j) {
  const s = lot.steps[i], r = s.rows[j];
  const dis = locked() ? "disabled" : "";
  const auto = j === 0 ? autoIn(lot, i) : null;
  return `<div class="tc-row" data-r="${j}">
    ${s.rows.length > 1 ? `<div class="tc-rowh"><span>${j + 1}번째 투입</span>${locked() ? "" : `<button class="link-danger tc-delrow" data-a="delrow">행 삭제</button>`}</div>` : ""}
    <div class="tc-times">
      <div class="tc-t"><span class="tc-lbl">In</span>${timeCell(i, j, "in")}</div>
      <div class="tc-t"><span class="tc-lbl">Out</span>${timeCell(i, j, "out")}</div>
      <div class="tc-dur" data-calc="dur"></div>
    </div>
    <div class="tc-qty">
      <div><span class="tc-lbl">In Q'ty</span><input type="text" inputmode="numeric" data-f="in_qty" value="${r.in_qty ?? ""}" placeholder="${auto ?? ""}" ${dis}></div>
      <div><span class="tc-lbl">Out Q'ty</span><input type="text" inputmode="numeric" data-f="out_qty" value="${r.out_qty ?? ""}" ${dis}></div>
      <div><span class="tc-lbl">Rej</span><b class="tc-rej" data-calc="rej"></b></div>
      <div><span class="tc-lbl">수율</span><b data-calc="ry"></b></div>
    </div>
    <div class="tc-qty tc-qty2">
      <div><span class="tc-lbl">Worker</span><input type="text" data-f="worker" value="${esc(r.worker)}" ${dis}></div>
      <div><span class="tc-lbl">M/G No.</span><input type="text" data-f="mg" value="${esc(r.mg)}" ${dis}></div>
    </div>
    ${s.conds.length ? `<details class="tc-conds" ${s._open ? "open" : ""}><summary>Working Condition <span class="muted" data-calc="cn"></span></summary>
      <div class="tc-condgrid">${s.conds.map((c) => `<div><span class="tc-lbl">${esc(c.name)}${c.unit ? ` (${esc(c.unit)})` : ""}</span>
        <input type="text" data-cv="${esc(c.name)}" value="${esc(r.cv[c.name] ?? "")}" placeholder="${esc(c.def || "")}" ${dis}></div>`).join("")}</div></details>` : ""}
  </div>`;
}
function stepHtml(i) {
  const s = lot.steps[i];
  if (editMode) {
    return `<section class="card tc-step tc-editing" data-s="${i}">
      <div class="tc-edrow"><span class="tc-no">${i + 1}</span>
        <input type="text" class="grow" data-e="name" value="${esc(s.name)}">
        <button class="btn small" data-a="up" ${i === 0 ? "disabled" : ""}>↑</button>
        <button class="btn small" data-a="down" ${i === lot.steps.length - 1 ? "disabled" : ""}>↓</button>
        <button class="btn small danger" data-a="delstep">🗑</button></div>
      <div class="tc-condedit">${s.conds.map((c, k) => `<span class="chip" >${esc(c.name)}${c.unit ? " " + esc(c.unit) : ""} <button class="tc-x" data-a="delcond" data-k="${k}">×</button></span>`).join("")}
        <button class="chip" data-a="addcond">＋ 조건 항목</button></div>
    </section>
    <button class="btn small tc-ins" data-a="addstep" data-at="${i + 1}">＋ 여기에 공정 추가</button>`;
  }
  return `<section class="card tc-step" data-s="${i}">
    <div class="tc-steph"><span class="tc-no">${i + 1}</span><b class="grow">${esc(s.name)}</b><span data-calc="state"></span></div>
    ${s.rows.map((_, j) => rowHtml(i, j)).join("")}
    <div class="row between tc-stepf"><span class="muted" data-calc="sy"></span>
      ${locked() ? "" : `<button class="btn small" data-a="addrow">＋ 행 추가 (나눠 투입)</button>`}</div>
  </section>`;
}
function drawLot() {
  const L = lot, dis = locked() ? "disabled" : "";
  view.innerHTML = `
    <div class="card tc-head">
      <div class="row between"><span class="muted">${esc(L.template_name)}${L.product ? " · " + esc(L.product) : ""}</span>
        ${locked() ? `<span class="tag done">마감</span>` : `<span class="tag">진행 중</span>`}</div>
      <div class="tc-grid4">
        <div><span class="tc-lbl">LOT No.</span><input type="text" data-h="lot_no" value="${esc(L.lot_no)}" ${dis}></div>
        <div><span class="tc-lbl">번호</span><input type="text" data-h="lot_seq" value="${esc(L.lot_seq)}" ${dis}></div>
        <div><span class="tc-lbl">Device</span><input type="text" data-h="device" value="${esc(L.device)}" ${dis}></div>
        <div><span class="tc-lbl">Remark</span><input type="text" data-h="remark" value="${esc(L.remark)}" ${dis}></div>
      </div>
      <div class="tc-sum" data-calc="sum"></div>
    </div>
    ${locked() ? "" : `<div class="row tc-tools"><button class="btn small ${editMode ? "primary" : ""}" data-a="edit">${editMode ? "✓ 공정 편집 끝내기" : "✏️ 공정 편집"}</button>
      ${editMode ? `<span class="muted">이름·순서·조건 항목을 바꿀 수 있어요</span>` : ""}</div>`}
    ${editMode ? `<button class="btn small tc-ins" data-a="addstep" data-at="0">＋ 맨 앞에 공정 추가</button>` : ""}
    ${L.steps.map((_, i) => stepHtml(i)).join("")}
    <div class="card"><h2>공정 특이사항</h2><textarea data-h="note" ${dis}>${esc(L.note)}</textarea></div>
    ${locked()
      ? `<button class="btn block" data-a="unlock">🔓 수정 잠금 해제</button>`
      : `<button class="btn primary block" data-a="close">✅ 카드 마감</button><p class="muted center">마감하면 수정이 잠겨요. 필요하면 잠금 해제할 수 있어요.</p>`}
    <div class="del-zone"><button class="link-danger" data-a="dellot">🗑 이 LOT 삭제</button></div>`;
  refreshCalc();
}
function refreshCalc() {
  const L = lot, now = nowDT();
  $$(".tc-step:not(.tc-editing)").forEach((sec) => {
    const i = +sec.dataset.s, s = L.steps[i];
    $('[data-calc="state"]', sec).innerHTML = STATE_TAG[stepState(s)];
    $$(".tc-row", sec).forEach((rowEl) => {
      const j = +rowEl.dataset.r, r = s.rows[j];
      const inQ = effIn(L, i, j);
      const rej = inQ != null && r.out_qty != null ? inQ - r.out_qty : null;
      const rejEl = $('[data-calc="rej"]', rowEl);
      rejEl.textContent = rej ?? "";
      rejEl.classList.toggle("bad", rej != null && rej < 0);
      $('[data-calc="ry"]', rowEl).textContent = pct(r.out_qty, inQ);
      $('[data-calc="dur"]', rowEl).textContent = r.in_at && !r.out_at ? (locked() ? "" : "⏱ " + (dur(r.in_at, now) || "방금")) : dur(r.in_at, r.out_at);
      const inp = $('[data-f="in_qty"]', rowEl);
      if (inp && j === 0) inp.placeholder = autoIn(L, i) ?? "";
      const cn = $('[data-calc="cn"]', rowEl);
      if (cn) { const n = s.conds.filter((c) => r.cv[c.name]).length; cn.textContent = `${n}/${s.conds.length}`; }
      $$("[data-cv]", rowEl).forEach((el) => { const c = s.conds.find((x) => x.name === el.dataset.cv); el.classList.toggle("tc-diff", !!(c?.def && el.value && el.value !== c.def)); });
    });
    const si = stepIn(L, i), so = stepOut(L, i);
    $('[data-calc="sy"]', sec).textContent = s.rows.length > 1 && (si != null || so != null) ? `공정 합계 In ${si ?? "-"} / Out ${so ?? "-"}  ${pct(so, si)}` : "";
  });
  const S = lotSummary(L), el = $('[data-calc="sum"]');
  if (el) el.innerHTML = `
    <div><span class="tc-lbl">투입</span><b>${S.firstIn ?? "-"}</b></div>
    <div><span class="tc-lbl">양품${S.lastOutName ? ` (${esc(S.lastOutName)})` : ""}</span><b>${S.lastOut ?? "-"}</b></div>
    <div><span class="tc-lbl">누적 수율</span><b class="tc-y">${S.yield || "-"}</b></div>
    <div><span class="tc-lbl">${S.end ? "리드타임" : "경과"}</span><b>${S.start ? dur(S.start, S.end || now) || "방금" : "-"}</b></div>`;
}

/* ---------- 입력 ---------- */
view.addEventListener("input", (e) => {
  if (!lot) return;
  const t = e.target;
  if (t.dataset.h) { lot[t.dataset.h] = t.value; if (t.dataset.h === "lot_no" || t.dataset.h === "lot_seq") $("#pageTitle").textContent = lotName(lot); changed(); return; }
  if (t.dataset.e === "name") { lot.steps[+t.closest(".tc-step").dataset.s].name = t.value; return; }
  const rowEl = t.closest(".tc-row"); if (!rowEl) return;
  const i = +t.closest(".tc-step").dataset.s, r = lot.steps[i].rows[+rowEl.dataset.r];
  if (t.dataset.cv != null) { r.cv[t.dataset.cv] = t.value; refreshCalc(); changed(); return; }
  const f = t.dataset.f; if (!f) return;
  if (f === "in_qty" || f === "out_qty") { t.value = t.value.replace(/[^\d.]/g, ""); r[f] = toNum(t.value); refreshCalc(); changed(); }
  else if (f === "worker" || f === "mg") { r[f] = t.value; if (f === "worker") localStorage.setItem("tc_worker", t.value); changed(); }
});
view.addEventListener("change", (e) => {
  if (!lot) return;
  const t = e.target, f = t.dataset.f;
  if (f !== "in_at" && f !== "out_at") return;
  const i = +t.closest(".tc-step").dataset.s, r = lot.steps[i].rows[+t.closest(".tc-row").dataset.r];
  r[f] = t.value; r[f.replace("_at", "_edit")] = !!t.value;
  if (!t.value) { r[f.replace("_at", "_edit")] = false; drawKeep(); } else refreshCalc();
  changed();
});
view.addEventListener("toggle", (e) => {
  if (!lot || !e.target.matches?.(".tc-conds")) return;
  lot.steps[+e.target.closest(".tc-step").dataset.s]._open = e.target.open;
}, true);
// 다시 그려도 스크롤 위치 유지
function drawKeep() { const y = window.scrollY; drawLot(); window.scrollTo(0, y); }

view.addEventListener("click", async (e) => {
  if (!lot) return;
  const b = e.target.closest("[data-a]"); if (!b) return;
  const a = b.dataset.a;
  const sec = b.closest(".tc-step"), i = sec ? +sec.dataset.s : -1;
  const rowEl = b.closest(".tc-row"), j = rowEl ? +rowEl.dataset.r : -1;
  const r = i >= 0 && j >= 0 ? lot.steps[i].rows[j] : null;
  const worker = () => { if (r && !r.worker) r.worker = localStorage.getItem("tc_worker") || ""; };

  if (a === "start") { r.in_at = nowDT(); r.in_edit = false; worker(); drawKeep(); changed(); toast(`${lot.steps[i].name} 시작 ${r.in_at.slice(11)}`); }
  else if (a === "stop") {
    r.out_at = nowDT(); r.out_edit = false; drawKeep(); changed();
    toast(`${lot.steps[i].name} 완료 ${r.out_at.slice(11)} · Out Q'ty를 넣어주세요`, 3000);
    $(`.tc-step[data-s="${i}"] .tc-row[data-r="${j}"] [data-f="out_qty"]`)?.focus();
  }
  else if (a === "man") {
    const w = b.dataset.w;
    r[w + "_at"] = w === "out" && r.in_at ? r.in_at : nowDT(); r[w + "_edit"] = true; worker();
    drawKeep(); changed();
    const inp = $(`.tc-step[data-s="${i}"] .tc-row[data-r="${j}"] [data-f="${w}_at"]`);
    if (inp) { inp.focus(); try { inp.showPicker(); } catch {} }
  }
  else if (a === "addrow") { const s = lot.steps[i]; s.rows.push(newRow(condDefaults(s.conds))); drawKeep(); changed(); }
  else if (a === "delrow") {
    if (!(await confirmDialog({ title: "이 행을 지울까요?", message: `${lot.steps[i].name} ${j + 1}번째 투입 기록이 지워져요.`, ok: "삭제", danger: true }))) return;
    lot.steps[i].rows.splice(j, 1); drawKeep(); changed();
  }
  else if (a === "edit") { if (!editMode) { editMode = true; editBase = JSON.stringify(structOf(lot.steps)); drawKeep(); } else await endEdit(); }
  else if (a === "up" || a === "down") { const k = a === "up" ? i - 1 : i + 1; [lot.steps[i], lot.steps[k]] = [lot.steps[k], lot.steps[i]]; drawKeep(); }
  else if (a === "delstep") {
    const s = lot.steps[i];
    const has = s.rows.some((x) => x.in_at || x.out_at || x.out_qty != null || x.in_qty != null);
    if (has && !(await confirmDialog({ title: `「${s.name}」 공정을 뺄까요?`, message: "이 공정에 적은 시간·수량 기록도 같이 지워져요.", ok: "빼기", danger: true }))) return;
    lot.steps.splice(i, 1); drawKeep();
  }
  else if (a === "addstep") {
    const at = +b.dataset.at;
    lot.steps.splice(at, 0, stepFromTpl({ name: "새 공정", conds: [] })); drawKeep();
    $(`.tc-step[data-s="${at}"] [data-e="name"]`)?.select();
  }
  else if (a === "addcond") {
    const name = prompt("조건 항목 이름 (예: Temp)"); if (!name?.trim()) return;
    const unit = prompt("단위 (없으면 비워두세요, 예: ℃)") || "";
    lot.steps[i].conds.push({ name: name.trim(), unit: unit.trim(), def: "" }); drawKeep();
  }
  else if (a === "delcond") { lot.steps[i].conds.splice(+b.dataset.k, 1); drawKeep(); }
  else if (a === "close") {
    const S = lotSummary(lot);
    const notDone = lot.steps.filter((s) => stepState(s) !== "done").map((s) => s.name);
    const ok = await confirmDialog({ title: "카드를 마감할까요?", ok: "마감",
      message: `${notDone.length ? `끝나지 않은 공정: ${notDone.join(", ")}. ` : ""}투입 ${S.firstIn ?? "-"} → 양품 ${S.lastOut ?? "-"} (${S.yield || "-"}). 마감하면 수정이 잠겨요.` });
    if (!ok) return;
    lot.status = "closed"; lot.closed_at = new Date().toISOString(); changed(); await flushSave(); drawKeep(); toast("마감했어요");
  }
  else if (a === "unlock") {
    if (!(await confirmDialog({ title: "잠금을 풀까요?", message: "다시 고칠 수 있게 '진행 중'으로 바뀌어요.", ok: "잠금 해제" }))) return;
    lot.status = "draft"; lot.closed_at = null; changed(); drawKeep();
  }
  else if (a === "dellot") {
    if (!(await confirmDialog({ title: "정말 삭제할까요?", danger: true, ok: "삭제", message: `「${lotName(lot)}」 카드가 지워져요. 되돌릴 수 없어요.` }))) return;
    const id = lot.id;
    const { error } = await sb.from("tc_lots").delete().eq("id", id);
    if (error) { toast("삭제 실패: " + error.message, 4000); return; }
    localStorage.removeItem(LKEY(id)); lot = null; location.hash = "#/";
  }
});

// 공정 편집 끝: 바뀐 게 있으면 "이 LOT만 / 양식에도 반영"
async function endEdit() {
  const now = JSON.stringify(structOf(lot.steps));
  if (now !== editBase) {
    let opts = [{ label: "이 LOT만", value: "lot", cls: "primary" }];
    if (lot.template_id) opts.push({ label: "양식에도 반영 (다음 LOT부터)", value: "tpl" });
    opts.push({ label: "편집 취소 (되돌리기)", value: "undo" });
    const v = await choose({ title: "공정을 바꿨어요", message: `양식 「${lot.template_name}」에도 반영할까요? 이미 만든 다른 LOT은 그대로예요.`, options: opts });
    if (v == null) return;           // 팝업 밖 눌러서 닫으면 편집 계속
    if (v === "undo") {
      const base = JSON.parse(editBase), byName = new Map(lot.steps.map((s) => [s.name, s]));
      lot.steps = base.map((b) => byName.get(b.name) ? { ...byName.get(b.name), conds: b.conds } : stepFromTpl(b));
    } else {
      changed();
      if (v === "tpl") {
        const { error } = await sb.from("tc_templates").update({ steps: structOf(lot.steps), updated_at: new Date().toISOString() }).eq("id", lot.template_id);
        toast(error ? "양식 반영 실패: " + error.message : "양식에도 반영했어요", error ? 4000 : 2200);
      }
    }
  }
  editMode = false; drawKeep();
}

/* ================= 양식 ================= */
async function renderTemplates() {
  $("#pageTitle").textContent = "양식";
  const tpls = await loadTemplates();
  view.innerHTML = `${tpls.map((t) => `<a class="card tc-lot" href="#/tpl?id=${t.id}"><b>${esc(t.name)}</b>
      <div class="muted">${esc(t.product)}${t.doc_no ? " · " + esc(t.doc_no) : ""}</div>
      <div class="muted tc-flow">${t.steps.map((s) => esc(s.name)).join(" → ")}</div></a>`).join("") || `<div class="card muted center">양식이 없어요</div>`}
    <button class="btn block" id="t_new">＋ 빈 양식 만들기</button>`;
  $("#t_new").onclick = async () => {
    const name = prompt("양식 이름 (예: 350bar)"); if (!name?.trim()) return;
    const { data, error } = await sb.from("tc_templates").insert({ name: name.trim(), steps: [] }).select().single();
    if (error) return toast("실패: " + error.message, 4000);
    location.hash = "#/tpl?id=" + data.id;
  };
}
async function renderTpl(id) {
  const { data: t, error } = await sb.from("tc_templates").select("*").eq("id", id).single();
  if (error || !t) throw error || new Error("양식을 찾을 수 없어요");
  $("#pageTitle").textContent = "양식 편집";
  let dirty = false;
  const draw = () => {
    view.innerHTML = `<div class="card">
      <label>양식 이름</label><input type="text" data-t="name" value="${esc(t.name)}">
      <div class="tc-grid2"><div><label>품명</label><input type="text" data-t="product" value="${esc(t.product)}"></div>
      <div><label>Device</label><input type="text" data-t="device" value="${esc(t.device)}"></div></div>
      <label>문서번호</label><input type="text" data-t="doc_no" value="${esc(t.doc_no)}"></div>
      <h3 class="tc-sec">공정 <span class="muted">${t.steps.length}</span></h3>
      ${t.steps.map((s, i) => `<div class="card tc-tplstep" data-s="${i}">
        <div class="tc-edrow"><span class="tc-no">${i + 1}</span><input type="text" class="grow" data-sn value="${esc(s.name)}">
          <button class="btn small" data-a="up" ${i === 0 ? "disabled" : ""}>↑</button>
          <button class="btn small" data-a="down" ${i === t.steps.length - 1 ? "disabled" : ""}>↓</button>
          <button class="btn small danger" data-a="del">🗑</button></div>
        ${(s.conds || []).map((c, k) => `<div class="tc-condrow" data-k="${k}">
          <input type="text" data-c="name" value="${esc(c.name)}" placeholder="조건 항목">
          <input type="text" data-c="unit" value="${esc(c.unit || "")}" placeholder="단위">
          <input type="text" data-c="def" value="${esc(c.def || "")}" placeholder="기본값">
          <button class="btn small danger" data-a="delc">×</button></div>`).join("")}
        <button class="btn small" data-a="addc">＋ 조건 항목</button></div>`).join("")}
      <button class="btn block" data-a="adds">＋ 공정 추가</button>
      <button class="btn primary block" style="margin-top:10px" data-a="save">저장</button>
      <p class="muted center">여기서 바꿔도 이미 만든 LOT은 그대로예요. 다음에 만드는 LOT부터 적용돼요.</p>
      <div class="del-zone"><button class="link-danger" data-a="deltpl">🗑 이 양식 삭제</button></div>`;
  };
  draw();
  view.oninput = (e) => {
    const el = e.target; dirty = true;
    if (el.dataset.t) t[el.dataset.t] = el.value;
    const sEl = el.closest(".tc-tplstep"); if (!sEl) return;
    const s = t.steps[+sEl.dataset.s];
    if (el.dataset.sn != null) s.name = el.value;
    if (el.dataset.c) s.conds[+el.closest(".tc-condrow").dataset.k][el.dataset.c] = el.value;
  };
  view.onclick = async (e) => {
    const b = e.target.closest("[data-a]"); if (!b) return;
    const sEl = b.closest(".tc-tplstep"), i = sEl ? +sEl.dataset.s : -1, a = b.dataset.a;
    const redraw = () => { dirty = true; const y = scrollY; draw(); scrollTo(0, y); };
    if (a === "up" || a === "down") { const k = a === "up" ? i - 1 : i + 1; [t.steps[i], t.steps[k]] = [t.steps[k], t.steps[i]]; redraw(); }
    else if (a === "del") { if (await confirmDialog({ title: `「${t.steps[i].name}」 공정을 뺄까요?`, ok: "빼기", danger: true })) { t.steps.splice(i, 1); redraw(); } }
    else if (a === "addc") { (t.steps[i].conds ||= []).push({ name: "", unit: "", def: "" }); redraw(); $$(`.tc-tplstep[data-s="${i}"] [data-c="name"]`).pop()?.focus(); }
    else if (a === "delc") { t.steps[i].conds.splice(+b.closest(".tc-condrow").dataset.k, 1); redraw(); }
    else if (a === "adds") { t.steps.push({ name: "", conds: [] }); redraw(); $$("[data-sn]").pop()?.focus(); }
    else if (a === "save") {
      t.steps = t.steps.filter((s) => s.name.trim()).map((s) => ({ name: s.name.trim(), conds: (s.conds || []).filter((c) => c.name.trim()) }));
      const { error } = await sb.from("tc_templates").update({ name: t.name.trim() || "양식", product: t.product, device: t.device, doc_no: t.doc_no, steps: t.steps, updated_at: new Date().toISOString() }).eq("id", t.id);
      if (error) return toast("저장 실패: " + error.message, 4000);
      dirty = false; toast("저장했어요"); draw();
    }
    else if (a === "deltpl") {
      if (!(await confirmDialog({ title: "양식을 삭제할까요?", message: "이미 만든 LOT은 그대로 남아요.", ok: "삭제", danger: true }))) return;
      const { error } = await sb.from("tc_templates").delete().eq("id", t.id);
      if (error) return toast("삭제 실패: " + error.message, 4000);
      dirty = false; location.hash = "#/templates";
    }
  };
  const mark = () => { if (location.hash.startsWith("#/tpl")) setSave(dirty ? "저장 안 됨" : ""); };
  const markLater = () => setTimeout(mark);
  view.addEventListener("input", mark); view.addEventListener("click", markLater);
  window.addEventListener("hashchange", function once() {
    window.removeEventListener("hashchange", once); view.oninput = view.onclick = null;
    view.removeEventListener("input", mark); view.removeEventListener("click", markLater);
  });
}

init();
