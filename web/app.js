import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY, VAPID_PUBLIC_KEY } from "./config.js";
import { openEditor, openViewer, composite, hasAnn, confirmDialog } from "./annotate.js";
// 주석 그리기는 PC(마우스·넓은 화면)에서만
const canAnnotate = () => true; // 폰·PC 모두 주석 가능

/* ================= 공통 도구 ================= */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const view = $("#view");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };
const mmdd = (s) => `${s.slice(5, 7)}.${s.slice(8, 10)}`;
const isWeekday = (s) => { const w = parse(s).getDay(); return w > 0 && w < 6; };
// 공휴일 (holidays.json: 우주항공청 월력요항 기준, 대체공휴일 포함)
let holidays = new Map();
try { holidays = new Map(Object.entries(JSON.parse(localStorage.getItem("holidays") || "{}"))); } catch {}
async function loadHolidays() {
  try {
    const j = await (await fetch("holidays.json")).json();
    holidays = new Map(Object.entries(j.holidays));
    localStorage.setItem("holidays", JSON.stringify(j.holidays));
  } catch (e) { console.warn("공휴일 정보를 불러오지 못했어요", e); }
}
const isWorkday = (s) => isWeekday(s) && !holidays.has(s); // 평일이면서 공휴일이 아닌 날
const WD = ["일", "월", "화", "수", "목", "금", "토"];
const STATUSES = ["진행중", "완료", "보류", "대기"];
const today = () => ymd(new Date());
const lines = (t) => String(t || "").split("\n").map((l) => l.trim().replace(/^[-•·]\s*/, "")).filter(Boolean);

function toast(msg, ms = 2200) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
}
function statusTag(s) {
  const cls = s === "완료" ? "done" : s === "보류" || s === "대기" ? "hold" : "";
  return `<span class="tag ${cls}">${esc(s)}</span>`;
}
function fail(e) { console.error(e); toast("오류: " + (e?.message || e), 4000); }

/* ================= 테마 ================= */
const darkQuery = matchMedia("(prefers-color-scheme: dark)");
const getTheme = () => localStorage.getItem("theme") || "dark";
function applyTheme() {
  const t = getTheme();
  const dark = t === "dark" || (t === "auto" && darkQuery.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  $('meta[name="theme-color"]')?.setAttribute("content", dark ? "#151a24" : "#1f4fd1");
}
darkQuery.addEventListener("change", applyTheme); // 폰 설정이 바뀌면 바로 반영

/* ================= 상태 ================= */
let sb, user;
var projects = [];
let installPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e; });

/* ================= 시작 ================= */
async function init() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(console.warn);
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return renderSetupNeeded();
  sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const holP = loadHolidays();
  if (!holidays.size) await holP; // 저장본이 없을 때(처음)만 기다림
  const { data } = await sb.auth.getSession();
  user = data.session?.user || null;
  sb.auth.onAuthStateChange((_e, s) => {
    const was = user?.id; user = s?.user || null;
    if (was !== user?.id) route();
  });
  window.addEventListener("hashchange", route);
  route();
}

async function route() {
  const [path, qs] = (location.hash.slice(1) || "/").split("?");
  const q = new URLSearchParams(qs || "");
  if (!user) { $("#tabs").hidden = true; return renderLogin(); }
  $("#tabs").hidden = false;
  const tab = { "/": "home", "/list": "list", "/search": "list", "/project": "list", "/write": "write", "/report": "report", "/settings": "settings" }[path] || "home";
  $$("#tabs a").forEach((a) => a.classList.toggle("on", a.dataset.tab === tab));
  window.scrollTo(0, 0);
  const myRoute = ++routeSeq;
  document.body.classList.add("loading"); // 상단 진행 표시줄
  try {
    // 프로젝트 목록은 저장해 둔 걸 바로 쓰고, 처음 한 번만 새로 받아옴 (기다리지 않음)
    if (!projectsFresh) { const p = loadProjects(); if (!projects.length) await p; else p.catch(console.warn); }
    if (path === "/list") return await renderList(q);
    if (path === "/search") return await renderSearch(q);
    if (path === "/project") return await renderProject(q);
    if (path === "/write") return await renderWrite(q);
    if (path === "/report") return await renderReport();
    if (path === "/settings") return await renderSettings();
    return await renderHome();
  } catch (e) { fail(e); view.innerHTML = `<div class="card alert"><h2>불러오기 실패</h2><p>${esc(e.message)}</p></div>`; }
  finally { if (myRoute === routeSeq) document.body.classList.remove("loading"); }
}
let routeSeq = 0;

/* ================= 데이터 ================= */
let projectsFresh = false;
try { projects = JSON.parse(localStorage.getItem("projects") || "[]"); } catch { projects = []; }
async function loadProjects() {
  const { data, error } = await sb.from("projects").select("*").order("sort").order("created_at");
  if (error) throw error;
  projects = data; projectsFresh = true;
  localStorage.setItem("projects", JSON.stringify(data));
}
const projName = (id) => projects.find((p) => p.id === id)?.name || "(삭제된 프로젝트)";

// 작성일 / 휴무일 전체 (빈 날 계산용)
async function loadMeta() {
  const [e, o] = await Promise.all([
    sb.from("entries").select("work_date"),
    sb.from("day_off").select("off_date,reason"),
  ]);
  if (e.error) throw e.error; if (o.error) throw o.error;
  const counts = new Map();
  e.data.forEach((r) => counts.set(r.work_date, (counts.get(r.work_date) || 0) + 1));
  const offs = new Map(o.data.map((r) => [r.off_date, r.reason]));
  const start = e.data.length ? e.data.map((r) => r.work_date).sort()[0] : null; // 기록 시작일
  return { counts, offs, start };
}
// 기간 안에서 일지도 휴무도 없는 평일
function missingDays(meta, from, to) {
  if (!meta.start) return [];
  const out = [];
  let d = from < meta.start ? meta.start : from;
  while (d <= to) {
    if (isWorkday(d) && !meta.counts.has(d) && !meta.offs.has(d)) out.push(d);
    d = addDays(d, 1);
  }
  return out;
}
function streakOf(meta) {
  let d = today(), n = 0;
  if (!meta.counts.has(d)) d = addDays(d, -1); // 오늘 아직이면 어제부터
  for (let i = 0; i < 800; i++, d = addDays(d, -1)) {
    if (!isWorkday(d)) continue;
    if (meta.counts.has(d)) n++;
    else if (meta.offs.has(d)) continue;
    else break;
  }
  return n;
}
async function setDayOff(date, reason = "휴무") {
  const { error } = await sb.from("day_off").upsert({ off_date: date, reason });
  if (error) throw error;
}
async function signedUrls(paths) {
  if (!paths.length) return {};
  const { data, error } = await sb.storage.from("photos").createSignedUrls(paths, 3600);
  if (error) throw error;
  return Object.fromEntries(data.map((d) => [d.path, d.signedUrl]));
}

/* ================= 설정 필요 / 로그인 ================= */
function renderSetupNeeded() {
  view.innerHTML = `<div class="card alert"><h2>Supabase 연결이 필요해요</h2>
    <p><b>config.js</b> 파일에 <b>SUPABASE_URL</b>과 <b>SUPABASE_ANON_KEY</b>를 넣어주세요.</p>
    <p class="muted">Supabase 대시보드 → Project Settings → API (또는 Data API / API Keys) 에서 복사할 수 있어요.</p></div>`;
}

function renderLogin() {
  $("#pageTitle").textContent = "업무일지"; $("#streak").textContent = "";
  view.innerHTML = `<div class="card"><h2>로그인</h2>
    <label>이메일</label><input id="em" type="email" autocomplete="username">
    <label>비밀번호</label><input id="pw" type="password" autocomplete="current-password">
    <div class="row" style="margin-top:14px"><button class="btn primary grow" id="login">로그인</button>
    <button class="btn grow" id="signup">처음이면 가입</button></div>
    <p class="muted" id="msg"></p></div>`;
  const creds = () => ({ email: $("#em").value.trim(), password: $("#pw").value });
  $("#login").onclick = async () => {
    const { error } = await sb.auth.signInWithPassword(creds());
    $("#msg").textContent = error ? "로그인 실패: " + error.message : "";
  };
  $("#signup").onclick = async () => {
    const { data, error } = await sb.auth.signUp(creds());
    $("#msg").textContent = error ? "가입 실패: " + error.message
      : data.session ? "" : "가입 완료! 메일함에서 인증 링크를 누른 뒤 로그인하세요.";
  };
}

/* ================= 오늘 (홈) ================= */
async function renderHome() {
  $("#pageTitle").textContent = "오늘";
  const t = today();
  const [meta, todayRes, nextRes] = await Promise.all([
    loadMeta(),
    sb.from("entries").select("id,title,status,starred,project_id").eq("work_date", t).order("created_at"),
    sb.from("entries").select("id,next_todo,project_id,work_date").neq("next_todo", "").gte("work_date", addDays(t, -14)).order("work_date", { ascending: false }).limit(10),
  ]);
  if (todayRes.error) throw todayRes.error;
  const streak = streakOf(meta);
  $("#streak").textContent = streak ? `🔥 ${streak}일 연속` : "";
  const missing = missingDays(meta, "2000-01-01", addDays(t, -1));
  const todayOff = meta.offs.get(t) || holidays.get(t) || (!isWeekday(t) ? "주말" : "");

  let html = "";
  if (!projects.length) {
    html += `<div class="card alert"><h2>먼저 프로젝트를 등록하세요</h2>
      <p>설정에서 진행 중인 프로젝트를 여러 줄로 붙여넣으면 한 번에 등록돼요.</p>
      <a class="btn primary" href="#/settings">프로젝트 등록하러 가기</a></div>`;
  }
  if (missing.length) {
    html += `<div class="card alert"><h2>⚠️ 비어 있는 날 ${missing.length}일</h2>
      <p class="muted">채우거나 휴무 처리하기 전에는 보고서를 만들 수 없어요.</p>
      ${missing.slice(-10).reverse().map((d) => `<div class="row between" style="margin-top:8px">
        <a class="chip missing" href="#/write?date=${d}">${mmdd(d)} (${WD[parse(d).getDay()]}) 쓰기</a>
        <button class="btn small" data-off="${d}">휴무 처리</button></div>`).join("")}
      ${missing.length > 10 ? `<p class="muted">외 ${missing.length - 10}일 더 있어요. 기록 탭 달력에서 확인하세요.</p>` : ""}</div>`;
  }
  html += `<div class="card"><div class="row between"><h2>${mmdd(t)} (${WD[new Date().getDay()]}) 오늘의 일지</h2>
      ${todayOff ? `<span class="tag hold">${esc(todayOff)}</span>` : ""}</div>
    ${todayRes.data.length ? todayRes.data.map(entryRow).join("") : `<p class="muted">아직 작성한 일지가 없어요.</p>`}
    <a class="btn primary block" style="margin-top:10px" href="#/write">＋ 일지 쓰기</a>
    ${!todayRes.data.length && !todayOff && isWorkday(t) ? `<button class="btn block" style="margin-top:8px" data-off="${t}">오늘은 휴무 (연차/출장 등)</button>` : ""}</div>`;
  if (nextRes.data?.length) {
    html += `<div class="card"><h2>최근 '다음 할 일'</h2>${nextRes.data.map((r) =>
      `<a class="entry" href="#/write?id=${r.id}"><span class="tag">${esc(projName(r.project_id))}</span>
       <span class="muted">${mmdd(r.work_date)}</span><div>${esc(r.next_todo)}</div></a>`).join("")}</div>`;
  }
  view.innerHTML = html;
  bindDayOff(renderHome);
}
function entryRow(r) {
  return `<a class="entry" href="#/write?id=${r.id}">
    <div><span class="tag">${esc(projName(r.project_id))}</span>${statusTag(r.status)}${r.starred ? '<span class="star">★</span>' : ""}</div>
    <div class="t">${esc(r.title)}</div>${r.work_date ? `<div class="muted">${mmdd(r.work_date)}</div>` : ""}</a>`;
}
function bindDayOff(rerender) {
  $$("[data-off]").forEach((b) => (b.onclick = async () => {
    const reason = prompt(`${mmdd(b.dataset.off)} 휴무 사유 (연차/휴일/출장 등)`, "연차");
    if (reason === null) return;
    try { await setDayOff(b.dataset.off, reason || "휴무"); toast("휴무 처리했어요"); rerender(); } catch (e) { fail(e); }
  }));
}

/* ================= 기록 (달력/목록) ================= */
async function renderList(q) {
  $("#pageTitle").textContent = "기록";
  const month = q.get("m") || today().slice(0, 7);
  const sel = q.get("d") || "";
  const pj = q.get("p") || "";
  const metaP = loadMeta(); // 아래 목록 조회와 동시에 진행
  const first = parse(month + "-01");
  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const prevM = ymd(new Date(first.getFullYear(), first.getMonth() - 1, 1)).slice(0, 7);
  const nextM = ymd(new Date(first.getFullYear(), first.getMonth() + 1, 1)).slice(0, 7);
  const link = (o) => { const p = new URLSearchParams({ m: month, d: sel, p: pj, ...o }); return "#/list?" + p; };

  let query = sb.from("entries").select("id,title,status,starred,project_id,work_date").order("work_date", { ascending: false }).order("created_at");
  let heading;
  if (sel) { query = query.eq("work_date", sel); heading = `${mmdd(sel)} (${WD[parse(sel).getDay()]}) 일지`; }
  else { query = query.gte("work_date", month + "-01").lte("work_date", month + "-" + pad(days)); heading = `${month.replace("-", "년 ")}월 일지`; }
  if (pj) query = query.eq("project_id", pj);
  const [meta, { data, error }] = await Promise.all([metaP, query]);
  if (error) throw error;
  const missSet = new Set(missingDays(meta, month + "-01", today() < month + "-" + pad(days) ? today() : month + "-" + pad(days)));

  // 일요일·공휴일 빨강, 토요일 파랑 (회색 칸)
  const dayCls = (d) => { const w = parse(d).getDay(); return holidays.has(d) || w === 0 ? "sun" : w === 6 ? "sat" : ""; };
  let cal = WD.map((w, i) => `<div class="h ${i === 0 ? "sun" : i === 6 ? "sat" : ""}">${w}</div>`).join("");
  for (let i = 0; i < first.getDay(); i++) cal += `<div class="d blank"></div>`;
  const monthHol = [];
  for (let i = 1; i <= days; i++) {
    const d = `${month}-${pad(i)}`;
    if (holidays.has(d)) monthHol.push(d);
    const cls = (meta.counts.has(d) ? "has" : meta.offs.has(d) ? "off" : missSet.has(d) ? "miss" : "") + " " + dayCls(d);
    cal += `<a class="d ${cls} ${d === sel ? "sel" : ""}" href="${link({ d })}" ${holidays.has(d) ? `title="${esc(holidays.get(d))}"` : ""}>${i}${meta.counts.get(d) > 1 ? `<sup>${meta.counts.get(d)}</sup>` : ""}</a>`;
  }

  view.innerHTML = `<form class="search" id="srch"><input type="search" id="srch_q" placeholder="🔍 일지 검색 (예: Crack, W/B 조건)" enterkeyhint="search"></form>
    <div class="card">
      <div class="row between"><a class="btn small" href="${link({ m: prevM, d: "" })}">◀</a>
        <b>${month.replace("-", "년 ")}월</b><a class="btn small" href="${link({ m: nextM, d: "" })}">▶</a></div>
      <div class="cal" style="margin-top:10px">${cal}</div>
      ${monthHol.length ? `<p class="hol-list">${monthHol.map((d) => `<span>${mmdd(d)} ${esc(holidays.get(d))}</span>`).join("")}</p>` : ""}
      <p class="muted">파랑: 작성 · 빨강: 비어 있음 · 회색: 휴무/주말/공휴일</p></div>
    <div class="card"><h2>📈 프로젝트 타임라인</h2>
      <div class="chips">${projects.filter((p) => !p.archived).map((p) => `<a class="chip" href="#/project?id=${p.id}">${esc(p.name)}</a>`).join("") || `<span class="muted">프로젝트가 없어요.</span>`}</div></div>
    <div class="card"><div class="row between"><h2>${heading}</h2>${sel ? `<a class="btn small" href="${link({ d: "" })}">월 전체</a>` : ""}</div>
      <select id="pj"><option value="">전체 프로젝트</option>${projects.map((p) => `<option value="${p.id}" ${p.id === pj ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select>
      ${data.length ? data.map(entryRow).join("") : `<p class="muted">일지가 없어요.</p>`}
      ${sel ? `<a class="btn primary block" style="margin-top:10px" href="#/write?date=${sel}">＋ ${mmdd(sel)} 일지 쓰기</a>
        ${missSet.has(sel) ? `<button class="btn block" style="margin-top:8px" data-off="${sel}">휴무 처리</button>` : ""}
        ${meta.offs.has(sel) ? `<button class="btn danger block" style="margin-top:8px" id="unoff">휴무 취소 (${esc(meta.offs.get(sel))})</button>` : ""}` : ""}</div>`;
  $("#pj").onchange = (e) => (location.hash = link({ p: e.target.value }));
  $("#srch").onsubmit = (e) => { e.preventDefault(); const v = $("#srch_q").value.trim(); if (v) location.hash = "#/search?q=" + encodeURIComponent(v); };
  bindDayOff(() => renderList(q));
  if ($("#unoff")) $("#unoff").onclick = async () => {
    const { error } = await sb.from("day_off").delete().eq("off_date", sel);
    if (error) return fail(error); toast("휴무를 취소했어요"); renderList(q);
  };
}

/* ================= 검색 ================= */
const SEARCH_FIELDS = ["title", "did", "progress", "result", "detail", "issue", "next_todo"];
const FIELD_LABEL = { title: "제목", did: "한 일", progress: "진행", result: "결과", detail: "내용", issue: "특이사항", next_todo: "다음 할 일" };
// 검색어 앞뒤 일부만 잘라 보여주고 검색어는 형광펜 표시
function snippet(text, term, width = 40) {
  const s = String(text || ""); const i = s.toLowerCase().indexOf(term.toLowerCase());
  if (i < 0) return esc(s.slice(0, width * 2));
  const a = Math.max(0, i - width), b = Math.min(s.length, i + term.length + width);
  return (a > 0 ? "…" : "") + esc(s.slice(a, i)) + `<mark>${esc(s.slice(i, i + term.length))}</mark>` + esc(s.slice(i + term.length, b)) + (b < s.length ? "…" : "");
}
async function renderSearch(q) {
  $("#pageTitle").textContent = "검색";
  const term = (q.get("q") || "").trim();
  const safe = term.replace(/[,()"\\%*]/g, " ").replace(/\s+/g, " ").trim(); // 검색 문법을 깨는 문자 제거
  view.innerHTML = `<form class="search" id="srch"><input type="search" id="srch_q" value="${esc(term)}" placeholder="🔍 일지 검색" enterkeyhint="search"></form><div id="s_out"></div>`;
  $("#srch").onsubmit = (e) => { e.preventDefault(); const v = $("#srch_q").value.trim(); if (v) location.hash = "#/search?q=" + encodeURIComponent(v); };
  if (!safe) { $("#srch_q").focus(); return; }

  const conds = SEARCH_FIELDS.map((f) => `${f}.ilike."%${safe}%"`);
  const projHit = projects.filter((p) => p.name.toLowerCase().includes(safe.toLowerCase())).map((p) => p.id);
  if (projHit.length) conds.push(`project_id.in.(${projHit.join(",")})`); // 프로젝트 이름으로도 찾기
  const { data, error } = await sb.from("entries").select("id,title,status,starred,project_id,work_date," + SEARCH_FIELDS.join(","))
    .or(conds.join(",")).order("work_date", { ascending: false }).limit(100);
  if (error) throw error;

  $("#s_out").innerHTML = `<div class="card"><h2>'${esc(term)}' 검색 결과 ${data.length}건${data.length === 100 ? " (최근 100건)" : ""}</h2>
    ${data.map((r) => {
      const f = SEARCH_FIELDS.find((k) => String(r[k] || "").toLowerCase().includes(safe.toLowerCase()));
      return `<a class="entry" href="#/write?id=${r.id}">
        <div><span class="tag">${esc(projName(r.project_id))}</span>${statusTag(r.status)}${r.starred ? '<span class="star">★</span>' : ""}
          <span class="muted">${mmdd(r.work_date)} (${WD[parse(r.work_date).getDay()]})</span></div>
        <div class="t">${f === "title" ? snippet(r.title, safe, 60) : esc(r.title)}</div>
        ${f && f !== "title" ? `<div class="snip"><b>${FIELD_LABEL[f]}</b> ${snippet(r[f], safe)}</div>` : ""}</a>`;
    }).join("") || `<p class="muted">찾는 내용이 없어요.</p>`}</div>`;
}

/* ================= 프로젝트 타임라인 ================= */
async function renderProject(q) {
  const id = q.get("id");
  const asc = q.get("asc") === "1";
  const p = projects.find((x) => x.id === id);
  $("#pageTitle").textContent = p ? p.name : "프로젝트";
  const { data, error } = await sb.from("entries").select("*, photos(path,caption,sort)").eq("project_id", id)
    .order("work_date", { ascending: asc }).order("created_at", { ascending: asc }).limit(300);
  if (error) throw error;
  data.forEach((e) => e.photos.sort((a, b) => a.sort - b.sort));
  const urls = await signedUrls(data.flatMap((e) => e.photos.slice(0, 4).map((ph) => ph.path)));

  const dates = data.map((e) => e.work_date).sort();
  const photoCount = data.reduce((n, e) => n + e.photos.length, 0);
  const latest = asc ? data[data.length - 1] : data[0];
  const openIssues = data.filter((e) => e.issue && e.status !== "완료").length;

  let html = `<div class="card"><div class="row between"><h2>📈 ${esc(p?.name || "")}</h2>
      <a class="btn small" href="#/project?id=${id}&asc=${asc ? 0 : 1}">${asc ? "최근 순" : "오래된 순"}</a></div>
    ${data.length ? `<div class="stats">
      <div><b>${dateRange(dates)}</b><span>기간</span></div>
      <div><b>${new Set(dates).size}일</b><span>작성일</span></div>
      <div><b>${data.length}건</b><span>일지</span></div>
      <div><b>${photoCount}장</b><span>사진</span></div></div>
      <p class="muted">최근 상태: ${statusTag(latest.status)} ${esc(latest.title)}${openIssues ? ` · <span style="color:var(--red)">완료 안 된 특이사항 ${openIssues}건</span>` : ""}</p>`
      : `<p class="muted">아직 이 프로젝트의 일지가 없어요.</p>`}</div>`;

  let curMonth = "";
  html += `<div class="card timeline">`;
  for (const e of data) {
    const m = e.work_date.slice(0, 7);
    if (m !== curMonth) { curMonth = m; html += `<div class="tl-month">${m.replace("-", "년 ")}월</div>`; }
    const did = lines(e.did);
    html += `<a class="tl-item" href="#/write?id=${e.id}">
      <div class="tl-date">${mmdd(e.work_date)}<span>${WD[parse(e.work_date).getDay()]}</span></div>
      <div class="tl-body">
        <div class="t">${esc(e.title)} ${statusTag(e.status)}${e.starred ? '<span class="star">★</span>' : ""}</div>
        ${did.slice(0, 3).map((l) => `<div class="tl-line">- ${esc(l)}</div>`).join("")}${did.length > 3 ? `<div class="muted">외 ${did.length - 3}줄</div>` : ""}
        ${lines(e.result).map((l) => `<div class="tl-line"><b>▶ 결과</b> ${esc(l)}</div>`).join("")}
        ${lines(e.detail).map((l) => `<div class="tl-line muted">&nbsp;&nbsp;· ${esc(l)}</div>`).join("")}
        ${lines(e.issue).map((l) => `<div class="tl-line" style="color:var(--red)">※ ${esc(l)}</div>`).join("")}
        ${e.photos.length ? `<div class="tl-photos">${e.photos.slice(0, 4).map((ph) => `<img loading="lazy" src="${urls[ph.path] || ""}" alt="${esc(ph.caption)}">`).join("")}
          ${e.photos.length > 4 ? `<span class="more">+${e.photos.length - 4}</span>` : ""}</div>` : ""}
      </div></a>`;
  }
  html += `</div>`;
  if (!data.length) html = html.replace(`<div class="card timeline"></div>`, "");
  view.innerHTML = html;
}

/* ================= 작성 / 수정 ================= */
async function renderWrite(q) {
  const id = q.get("id");
  $("#pageTitle").textContent = id ? "일지 수정" : "일지 쓰기";
  const active = projects.filter((p) => !p.archived);
  if (!projects.length) { location.hash = "#/settings"; toast("먼저 프로젝트를 등록하세요"); return; }

  let e = { work_date: q.get("date") || today(), project_id: active[0]?.id || "", title: "", did: "", status: "진행중",
    progress: "", result: "", detail: "", issue: "", next_todo: "", starred: false };
  let oldPhotos = [];
  if (id) {
    const [er, pr] = await Promise.all([
      sb.from("entries").select("*").eq("id", id).single(),
      sb.from("photos").select("*").eq("entry_id", id).order("sort"),
    ]);
    if (er.error) throw er.error;
    e = er.data;
    const urls = await signedUrls(pr.data.map((p) => p.path));
    oldPhotos = pr.data.map((p) => ({ ...p, url: urls[p.path], deleted: false, origCaption: p.caption }));
  }
  const newPhotos = []; // {blob, url, caption}

  const projOpts = projects.filter((p) => !p.archived || p.id === e.project_id)
    .map((p) => `<option value="${p.id}" ${p.id === e.project_id ? "selected" : ""}>${esc(p.name)}</option>`).join("");

  view.innerHTML = `<div class="card">
    <div class="row"><div class="grow"><label>날짜 <span class="req">*</span></label><input id="f_date" type="date" value="${e.work_date}"></div>
      <div class="grow"><label>프로젝트 <span class="req">*</span></label><select id="f_proj">${projOpts}</select></div></div>
    ${!id ? `<details><summary>지난 일지 불러와서 쓰기</summary><select id="f_copy" style="margin-top:8px"><option value="">불러올 일지 선택</option></select></details>` : ""}
    <label>제목 <span class="req">*</span> <span class="muted">(보고서의 1-1. 항목이 돼요)</span></label>
    <input id="f_title" type="text" value="${esc(e.title)}" placeholder="예: Upper port MIM 불량 확인">
    <label>한 일 <span class="req">*</span> <span class="muted">(한 줄에 하나씩)</span></label>
    <textarea id="f_did" placeholder="MIM Gate burr 확인&#10;샘플 20ea 사상 후 외관 검사">${esc(e.did)}</textarea>
    <label>진행사항</label>
    <div class="chips" id="f_status">${STATUSES.map((s) => `<button type="button" class="chip ${s === e.status ? "on" : ""}" data-s="${s}">${s}</button>`).join("")}</div>
    <input id="f_progress" type="text" style="margin-top:8px" value="${esc(e.progress)}" placeholder="예: 협력사 회신 대기 중, 70%">
    <label>결과</label><textarea id="f_result" placeholder="예: 사상 양품 18ea / 불량 2ea">${esc(e.result)}</textarea>
    <label>내용 <span class="muted">(결과의 자세한 내용·수치, 보고서에서 결과 아래에 들어가요)</span></label>
    <textarea id="f_detail" placeholder="예: 불량 2ea 모두 Gate 부 burr 0.2mm 이상&#10;측정: 평균 7.82mm (n=20)">${esc(e.detail || "")}</textarea>
    <label>특이사항</label><textarea id="f_issue" placeholder="예: MIM 원자재 Crack 발견 → 협력사 확인 요청">${esc(e.issue)}</textarea>
    <label>다음 할 일</label><input id="f_next" type="text" value="${esc(e.next_todo)}" placeholder="예: 신뢰성 시험 의뢰">
    <label class="check"><input id="f_star" type="checkbox" ${e.starred ? "checked" : ""}> ★ 월간/연간 보고에 꼭 넣기</label>
  </div>
  <div class="card"><div class="row between"><h2>사진</h2>
      <label class="btn small" style="margin:0;color:var(--text)">📷 추가<input id="f_files" type="file" accept="image/*" multiple hidden></label></div>
    <div class="photos" id="f_photos"></div><p class="muted">사진은 자동으로 줄여서 올라가요. 캡션은 보고서에서 사진 아래에 표시돼요.</p></div>
  <button class="btn primary block" id="save">저장</button>
  ${id ? `<div class="del-zone"><button class="link-danger" id="del">🗑 이 일지 삭제</button></div>` : ""}`;

  let status = e.status;
  $$("#f_status .chip").forEach((c) => (c.onclick = () => {
    status = c.dataset.s; $$("#f_status .chip").forEach((x) => x.classList.toggle("on", x === c));
  }));

  const drawPhotos = () => {
    const all = [...oldPhotos.filter((p) => !p.deleted).map((p, i) => ({ p, kind: "old", i })), ...newPhotos.map((p, i) => ({ p, kind: "new", i }))];
    const pc = canAnnotate();
    $("#f_photos").innerHTML = all.map(({ p, kind, i }) => `<div class="photo">
      <div class="ph-wrap" data-k="${kind}" data-i="${i}"><img src="${p.url}" alt="">${hasAnn(p) ? `<span class="ann-badge">✏️ 주석</span>` : ""}</div>
      <input type="text" placeholder="캡션" value="${esc(p.caption)}" data-k="${kind}" data-i="${i}">
      <div class="ph-btns">${pc ? `<button class="ann-btn" data-k="${kind}" data-i="${i}">✏️ 주석</button>` : ""}
      <button class="x" data-k="${kind}" data-i="${i}">삭제</button></div></div>`).join("");
    const pick = (el) => (el.dataset.k === "old" ? oldPhotos.filter((p) => !p.deleted) : newPhotos)[+el.dataset.i];
    // 주석 있는 사진은 썸네일에도 주석을 입혀서 보여줌
    $$("#f_photos .ph-wrap").forEach((w) => {
      const p = pick(w);
      if (hasAnn(p)) composite(p.url, p.annotations, 480).then((r) => (w.querySelector("img").src = r.data)).catch(console.warn);
    });
    const edit = async (p) => {
      const res = await openEditor({ url: p.url, annotations: p.annotations, caption: p.caption });
      if (!res) return;
      if (p.id) { // 이미 저장된 사진은 바로 저장
        const { error } = await sb.from("photos").update({ annotations: res }).eq("id", p.id);
        if (error) return fail(error);
        toast("주석을 저장했어요");
      } else toast("일지를 저장하면 주석도 같이 저장돼요");
      p.annotations = res; drawPhotos();
    };
    $$("#f_photos .ph-wrap").forEach((w) => (w.onclick = () => {
      const p = pick(w);
      openViewer({ url: p.url, annotations: p.annotations, caption: p.caption, canEdit: canAnnotate(), onEdit: () => edit(p) });
    }));
    $$("#f_photos .ann-btn").forEach((b) => (b.onclick = () => edit(pick(b))));
    $$("#f_photos input").forEach((inp) => (inp.oninput = () => {
      const arr = inp.dataset.k === "old" ? oldPhotos.filter((p) => !p.deleted) : newPhotos;
      arr[+inp.dataset.i].caption = inp.value;
    }));
    $$("#f_photos .x").forEach((b) => (b.onclick = () => {
      if (b.dataset.k === "old") oldPhotos.filter((p) => !p.deleted)[+b.dataset.i].deleted = true;
      else newPhotos.splice(+b.dataset.i, 1);
      drawPhotos();
    }));
  };
  drawPhotos();
  $("#f_files").onchange = async (ev) => {
    for (const f of ev.target.files) {
      try { const blob = await compress(f); newPhotos.push({ blob, url: URL.createObjectURL(blob), caption: "" }); }
      catch (err) { fail(err); }
    }
    ev.target.value = ""; drawPhotos();
  };

  // 지난 일지 불러오기
  if ($("#f_copy")) {
    const fillCopy = async () => {
      const { data } = await sb.from("entries").select("id,title,work_date").eq("project_id", $("#f_proj").value)
        .order("work_date", { ascending: false }).limit(20);
      $("#f_copy").innerHTML = `<option value="">불러올 일지 선택 (${esc(projName($("#f_proj").value))})</option>` +
        (data || []).map((r) => `<option value="${r.id}">${mmdd(r.work_date)} ${esc(r.title)}</option>`).join("");
    };
    fillCopy(); $("#f_proj").addEventListener("change", fillCopy);
    $("#f_copy").onchange = async (ev) => {
      if (!ev.target.value) return;
      const { data } = await sb.from("entries").select("*").eq("id", ev.target.value).single();
      $("#f_title").value = data.title; $("#f_did").value = data.did; $("#f_progress").value = data.progress;
      $("#f_result").value = data.result; $("#f_detail").value = data.detail || ""; $("#f_issue").value = data.issue; $("#f_next").value = data.next_todo;
      toast("내용을 불러왔어요. 날짜·사진은 새로 넣으세요.");
    };
  }

  $("#save").onclick = async () => {
    const rec = {
      work_date: $("#f_date").value, project_id: $("#f_proj").value, title: $("#f_title").value.trim(),
      did: $("#f_did").value.trim(), status, progress: $("#f_progress").value.trim(), result: $("#f_result").value.trim(), detail: $("#f_detail").value.trim(),
      issue: $("#f_issue").value.trim(), next_todo: $("#f_next").value.trim(), starred: $("#f_star").checked,
      updated_at: new Date().toISOString(),
    };
    if (!rec.work_date || !rec.project_id || !rec.title || !rec.did) return toast("날짜·프로젝트·제목·한 일은 꼭 적어주세요");
    const btn = $("#save"); btn.disabled = true; btn.textContent = "저장 중…";
    try {
      let entryId = id;
      if (id) { const { error } = await sb.from("entries").update(rec).eq("id", id); if (error) throw error; }
      else { const { data, error } = await sb.from("entries").insert(rec).select("id").single(); if (error) throw error; entryId = data.id; }

      // 기존 사진 삭제/캡션 수정 + 새 사진 업로드를 모두 동시에 진행
      const jobs = [];
      const gone = oldPhotos.filter((p) => p.deleted);
      if (gone.length) {
        jobs.push(sb.storage.from("photos").remove(gone.map((p) => p.path)));
        jobs.push(sb.from("photos").delete().in("id", gone.map((p) => p.id)));
      }
      oldPhotos.filter((p) => !p.deleted && p.caption !== p.origCaption)
        .forEach((p) => jobs.push(sb.from("photos").update({ caption: p.caption }).eq("id", p.id)));

      const base = oldPhotos.filter((p) => !p.deleted).length;
      let done = 0;
      if (newPhotos.length) btn.textContent = `사진 올리는 중… (0/${newPhotos.length})`;
      const uploads = newPhotos.map(async (p, i) => {
        const path = `${user.id}/${entryId}/${crypto.randomUUID()}.jpg`;
        const up = await sb.storage.from("photos").upload(path, p.blob, { contentType: "image/jpeg" });
        if (up.error) throw up.error;
        btn.textContent = `사진 올리는 중… (${++done}/${newPhotos.length})`;
        return { entry_id: entryId, path, caption: p.caption, sort: base + i, annotations: p.annotations || [] };
      });
      const [rows] = await Promise.all([Promise.all(uploads), ...jobs.map((j) => j.then((r) => { if (r.error) throw r.error; }))]);
      if (rows.length) { const { error } = await sb.from("photos").insert(rows); if (error) throw error; }
      toast("저장했어요 ✅");
      location.hash = "#/";
    } catch (err) { fail(err); btn.disabled = false; btn.textContent = "저장"; }
  };

  if ($("#del")) $("#del").onclick = async () => {
    const n = oldPhotos.length;
    const ok = await confirmDialog({ title: "정말 삭제할까요?", danger: true, ok: "삭제", cancel: "취소",
      message: `「${e.title}」 일지${n ? `와 사진 ${n}장` : ""}이 지워져요. 되돌릴 수 없어요.` });
    if (!ok) return;
    try {
      const paths = oldPhotos.map((p) => p.path);
      if (paths.length) await sb.storage.from("photos").remove(paths);
      const { error } = await sb.from("entries").delete().eq("id", id);
      if (error) throw error;
      toast("삭제했어요"); location.hash = "#/";
    } catch (err) { fail(err); }
  };
}

// 사진 줄이기: 긴 변 1600px, JPEG 80%
async function compress(file, max = 1600, quality = 0.8) {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("사진 변환 실패"))), "image/jpeg", quality));
}

/* ================= 보고서 ================= */
function periodOf(key) {
  const t = new Date(); const T = ymd(t);
  const monday = (d) => { const x = new Date(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
  if (key === "thisWeek") { const m = monday(t); return [ymd(m), addDays(ymd(m), 4)]; }
  if (key === "lastWeek") { const m = monday(t); m.setDate(m.getDate() - 7); return [ymd(m), addDays(ymd(m), 4)]; }
  if (key === "thisMonth") return [ymd(new Date(t.getFullYear(), t.getMonth(), 1)), ymd(new Date(t.getFullYear(), t.getMonth() + 1, 0))];
  if (key === "lastMonth") return [ymd(new Date(t.getFullYear(), t.getMonth() - 1, 1)), ymd(new Date(t.getFullYear(), t.getMonth(), 0))];
  if (key === "thisYear") return [`${t.getFullYear()}-01-01`, `${t.getFullYear()}-12-31`];
  return [T, T];
}

async function renderReport() {
  $("#pageTitle").textContent = "보고서";
  const P = [["thisWeek", "이번 주"], ["lastWeek", "지난 주"], ["thisMonth", "이번 달"], ["lastMonth", "지난 달"], ["thisYear", "올해"]];
  let [from, to] = periodOf("thisWeek");
  const sel = new Set(projects.filter((p) => !p.archived).map((p) => p.id));

  view.innerHTML = `<div class="card"><h2>기간</h2>
      <div class="chips" id="r_p">${P.map(([k, n], i) => `<button class="chip ${i === 0 ? "on" : ""}" data-k="${k}">${n}</button>`).join("")}</div>
      <div class="row" style="margin-top:8px"><input id="r_from" type="date" class="grow" value="${from}"> ~ <input id="r_to" type="date" class="grow" value="${to}"></div>
      <h2 style="margin-top:14px">프로젝트</h2>
      <div class="chips" id="r_proj">${projects.map((p) => `<button class="chip ${sel.has(p.id) ? "on" : ""}" data-id="${p.id}">${esc(p.name)}</button>`).join("")}</div>
      <label class="check"><input id="r_star" type="checkbox"> ★ 표시한 일지만 (월간/연간 요약용)</label>
      <label>보고서 제목</label><input id="r_title" type="text" placeholder="비워두면 자동 (예: 12.10~12.12 압력센서 W/B 양산 가능성 검토)">
      <button class="btn primary block" style="margin-top:14px" id="r_go">보고서 만들기</button></div>
    <div id="r_out"></div>`;

  $$("#r_p .chip").forEach((c) => (c.onclick = () => {
    $$("#r_p .chip").forEach((x) => x.classList.toggle("on", x === c));
    [from, to] = periodOf(c.dataset.k); $("#r_from").value = from; $("#r_to").value = to;
  }));
  $("#r_from").onchange = () => $$("#r_p .chip").forEach((x) => x.classList.remove("on"));
  $("#r_to").onchange = $("#r_from").onchange;
  $$("#r_proj .chip").forEach((c) => (c.onclick = () => {
    sel.has(c.dataset.id) ? sel.delete(c.dataset.id) : sel.add(c.dataset.id); c.classList.toggle("on");
  }));

  $("#r_go").onclick = async () => {
    from = $("#r_from").value; to = $("#r_to").value;
    if (!from || !to || from > to) return toast("기간을 확인하세요");
    if (!sel.size) return toast("프로젝트를 하나 이상 고르세요");
    const out = $("#r_out"); out.innerHTML = `<p class="muted center">만드는 중…</p>`;
    try {
      // 일지+사진 조회와 빈 날 확인을 한 번에 (요청 1회 시간)
      let qy = sb.from("entries").select("*, photos(*)").gte("work_date", from).lte("work_date", to).in("project_id", [...sel])
        .order("work_date").order("created_at");
      if ($("#r_star").checked) qy = qy.eq("starred", true);
      const [meta, { data: entries, error }] = await Promise.all([loadMeta(), qy]);
      if (error) throw error;
      // 잠금: 비어 있는 평일이 있으면 보고서 불가
      const end = to < today() ? to : today();
      const miss = missingDays(meta, from, end);
      if (miss.length) {
        out.innerHTML = `<div class="card alert"><h2>🔒 보고서를 만들 수 없어요</h2>
          <p>이 기간에 비어 있는 평일이 <b>${miss.length}일</b> 있어요. 일지를 쓰거나 휴무 처리하면 열려요.</p>
          ${miss.map((d) => `<div class="row between" style="margin-top:8px"><a class="chip missing" href="#/write?date=${d}">${mmdd(d)} (${WD[parse(d).getDay()]}) 쓰기</a>
            <button class="btn small" data-off="${d}">휴무 처리</button></div>`).join("")}</div>`;
        bindDayOff(() => $("#r_go").click());
        return;
      }
      if (!entries.length) { out.innerHTML = `<div class="card"><p class="muted">이 기간에 해당하는 일지가 없어요.</p></div>`; return; }
      const photos = entries.flatMap((e) => e.photos || []).sort((a, b) => a.sort - b.sort);

      const rep = buildReport(entries, photos || []);
      const autoTitle = `${mmdd(from)}~${mmdd(to)} ${rep.sections.length === 1 ? rep.sections[0].name : "업무 보고"}`;
      const title = () => $("#r_title").value.trim() || autoTitle;
      const draw = () => {
        out.innerHTML = `<div class="card"><div class="row between"><h2>미리보기</h2>
          <span class="muted">일지 ${entries.length}건 · 사진 ${(photos || []).length}장</span></div>
          <pre class="report" id="r_text">${esc(reportText(title(), rep))}</pre>
          <div class="row" style="margin-top:10px"><button class="btn primary grow" id="r_copy">📋 텍스트 복사</button>
          <button class="btn primary grow" id="r_ppt">📊 PPT 본문 다운로드</button></div></div>`;
        $("#r_copy").onclick = async () => {
          try { await navigator.clipboard.writeText(reportText(title(), rep)); toast("복사했어요"); }
          catch { const r = document.createRange(); r.selectNodeContents($("#r_text")); getSelection().removeAllRanges(); getSelection().addRange(r); toast("선택된 글을 길게 눌러 복사하세요"); }
        };
        $("#r_ppt").onclick = async () => {
          const b = $("#r_ppt"); b.disabled = true; b.textContent = "PPT 만드는 중…";
          try { await makePpt(title(), rep); } catch (err) { fail(err); }
          b.disabled = false; b.textContent = "📊 PPT 본문 다운로드";
        };
      };
      draw();
      $("#r_title").oninput = draw;
    } catch (err) { fail(err); out.innerHTML = ""; }
  };
}

// 프로젝트 → 제목별로 묶기
function buildReport(entries, photos) {
  const order = new Map(projects.map((p, i) => [p.id, i]));
  const byProj = new Map();
  for (const e of entries) {
    if (!byProj.has(e.project_id)) byProj.set(e.project_id, new Map());
    const groups = byProj.get(e.project_id);
    const key = e.title.trim();
    if (!groups.has(key)) groups.set(key, { title: key, dates: [], status: e.status, did: [], progress: [], result: [], detail: [], issue: [], photos: [] });
    const g = groups.get(key);
    g.dates.push(e.work_date); g.status = e.status;
    g.did.push(...lines(e.did)); if (e.progress) g.progress.push(e.progress);
    g.result.push(...lines(e.result)); g.detail.push(...lines(e.detail)); g.issue.push(...lines(e.issue));
    g.photos.push(...photos.filter((p) => p.entry_id === e.id));
  }
  const sections = [...byProj.entries()].sort((a, b) => (order.get(a[0]) ?? 99) - (order.get(b[0]) ?? 99))
    .map(([pid, groups]) => ({ name: projName(pid), groups: [...groups.values()] }));
  const nexts = entries.filter((e) => e.next_todo).map((e) => ({ proj: projName(e.project_id), text: e.next_todo }));
  return { sections, nexts };
}
function dateRange(dates) {
  const u = [...new Set(dates)].sort();
  return u.length === 1 ? mmdd(u[0]) : `${mmdd(u[0])}~${mmdd(u[u.length - 1])}`;
}
function reportText(title, rep) {
  const out = [title, ""];
  rep.sections.forEach((s, i) => {
    out.push(`${i + 1}. ${s.name}`);
    s.groups.forEach((g, j) => {
      out.push(` ${i + 1}-${j + 1}. ${g.title} (${dateRange(g.dates)}) [${g.status}]`);
      g.did.forEach((l) => out.push(`   - ${l}`));
      g.progress.forEach((l) => out.push(`   · 진행: ${l}`));
      g.result.forEach((l) => out.push(`   ▶ 결과: ${l}`));
      g.detail.forEach((l) => out.push(`      · ${l}`));
      g.issue.forEach((l) => out.push(`   ※ 특이사항: ${l}`));
    });
    out.push("");
  });
  if (rep.nexts.length) {
    out.push("■ 다음 할 일");
    rep.nexts.forEach((n) => out.push(` - [${n.proj}] ${n.text}`));
  }
  return out.join("\n").trim();
}

// PPT 본문 장 생성 (16:9, 13.33 x 7.5 in)
async function makePpt(title, rep) {
  // 라이브러리 불러오기 + 사진 주소 받기 + 사진 다운로드를 동시에
  // 주석 있는 사진은 주석을 입힌 이미지로
  const allPhotos = rep.sections.flatMap((s) => s.groups.flatMap((g) => g.photos));
  const imgsP = signedUrls(allPhotos.map((p) => p.path)).then((urls) =>
    Promise.all(allPhotos.map((p) => {
      const u = urls[p.path]; if (!u) return null;
      return (hasAnn(p) ? composite(u, p.annotations) : toDataUrl(u)).then((img) => [p.path, img]).catch(() => null);
    })))
    .then((list) => Object.fromEntries(list.filter(Boolean)));
  const [, imgs] = await Promise.all([loadPptLib(), imgsP]);
  const pptx = new window.PptxGenJS();
  pptx.layout = "LAYOUT_WIDE"; pptx.title = title;
  const FONT = "맑은 고딕", X = 0.6, W = 12.1, BOTTOM = 7.05;

  let slide, y;
  const newSlide = (heading) => {
    slide = pptx.addSlide();
    slide.addText(heading, { x: 0.4, y: 0.25, w: 12.5, h: 0.55, fontFace: FONT, fontSize: 20, bold: true, color: "1C2333", margin: 0 });
    slide.addShape("line", { x: 0.4, y: 0.85, w: 12.5, h: 0, line: { color: "1F4FD1", width: 2 } });
    y = 1.05;
  };
  const estLines = (t, perLine) => Math.max(1, Math.ceil(t.length / perLine));

  for (let i = 0; i < rep.sections.length; i++) {
    const s = rep.sections[i]; const heading = `${i + 1}. ${s.name}`;
    newSlide(heading);
    for (let j = 0; j < s.groups.length; j++) {
      const g = s.groups[j];
      const runs = [{ text: `${i + 1}-${j + 1}. ${g.title} (${dateRange(g.dates)})`, options: { bold: true, fontSize: 15, breakLine: true } }];
      let n = 1.3;
      const add = (txt, opt = {}) => { runs.push({ text: txt, options: { fontSize: 12, breakLine: true, ...opt } }); n += estLines(txt, 95); };
      g.did.forEach((l) => add(`   - ${l}`));
      g.progress.forEach((l) => add(`   · 진행: ${l}`, { color: "444444" }));
      g.result.forEach((l) => add(`   ▶ 결과: ${l}`, { bold: true }));
      g.detail.forEach((l) => add(`        · ${l}`));
      g.issue.forEach((l) => add(`   ※ 특이사항: ${l}`, { color: "C00000" }));
      const h = n * 0.21 + 0.1;
      if (y + Math.min(h, 1) > BOTTOM) newSlide(heading + " (계속)");
      slide.addText(runs, { x: X, y, w: W, h, fontFace: FONT, valign: "top", margin: 0, color: "1C2333" });
      y += h + 0.1;

      // 사진: 주석 있는 사진을 먼저 한 줄에 2장(크게), 나머지는 한 줄에 4장
      const GAP = 0.15, CAP = 0.28;
      const SIZE = { small: { per: 4, PW: 2.9, PH: 1.9, fs: 10 }, big: { per: 2, PW: 5.95, PH: 3.9, fs: 11 } };
      const rows = [];
      for (const p of [...g.photos.filter(hasAnn), ...g.photos.filter((x) => !hasAnn(x))]) {
        const kind = hasAnn(p) ? "big" : "small", last = rows[rows.length - 1];
        if (last && last.kind === kind && last.items.length < SIZE[kind].per) last.items.push(p);
        else rows.push({ kind, items: [p] });
      }
      for (const row of rows) {
        const { PW, PH, fs } = SIZE[row.kind];
        if (y + PH + CAP > BOTTOM) newSlide(heading + " (계속)");
        row.items.forEach((p, c) => {
          const img = imgs[p.path]; if (!img) return;
          const { data, w, h: ih } = img;
          const sc = Math.min(PW / w, PH / ih); const dw = w * sc, dh = ih * sc;
          const px = X + c * (PW + GAP);
          slide.addImage({ data, x: px + (PW - dw) / 2, y: y + (PH - dh) / 2, w: dw, h: dh });
          if (p.caption) slide.addText(p.caption, { x: px, y: y + PH, w: PW, h: CAP, fontFace: FONT, fontSize: fs, align: "center", color: "444444", margin: 0 });
        });
        y += PH + CAP + 0.12;
      }
    }
  }
  if (rep.nexts.length) {
    newSlide("■ 다음 할 일");
    slide.addText(rep.nexts.map((n) => ({ text: `- [${n.proj}] ${n.text}`, options: { fontSize: 13, breakLine: true } })),
      { x: X, y, w: W, h: BOTTOM - y, fontFace: FONT, valign: "top", margin: 0 });
  }
  const safe = title.replace(/[\\/:*?"<>|]/g, "_");
  await pptx.writeFile({ fileName: `${safe}.pptx` });
}
// PPT 라이브러리는 PPT 버튼을 처음 누를 때만 불러옴 (앱 시작을 가볍게)
let pptLibP = null;
function loadPptLib() {
  if (window.PptxGenJS) return Promise.resolve();
  return (pptLibP ??= new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js";
    s.onload = res;
    s.onerror = () => { pptLibP = null; rej(new Error("PPT 라이브러리를 불러오지 못했어요. 인터넷 연결을 확인하세요.")); };
    document.head.appendChild(s);
  }));
}
async function toDataUrl(url) {
  const blob = await (await fetch(url)).blob();
  const data = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
  const bmp = await createImageBitmap(blob); const w = bmp.width, h = bmp.height; bmp.close?.();
  return { data, w, h };
}

/* ================= 설정 ================= */
async function renderSettings() {
  $("#pageTitle").textContent = "설정";
  const { data: offs } = await sb.from("day_off").select("*").gte("off_date", addDays(today(), -60)).order("off_date");
  const perm = "Notification" in window ? Notification.permission : "unsupported";
  const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.ready.catch(() => null) : null;
  const sub = reg?.pushManager ? await reg.pushManager.getSubscription() : null;

  view.innerHTML = `
  <div class="card"><h2>🔔 알림</h2>
    <p class="muted">평일 <b>16:00</b>, <b>17:00</b>에 오늘 일지가 없으면 알림, 다음 날 <b>08:30</b>에 전날 일지가 비었으면 독촉해요.</p>
    <p>이 기기 상태: <b>${sub ? "✅ 알림 받는 중" : perm === "denied" ? "⛔ 알림 차단됨 (브라우저 설정에서 허용 필요)" : perm === "unsupported" ? "이 브라우저는 알림을 지원하지 않아요" : "꺼져 있음"}</b></p>
    <div class="row"><button class="btn primary grow" id="s_push">${sub ? "알림 다시 연결" : "이 기기에서 알림 켜기"}</button>
      <button class="btn grow" id="s_test">테스트 알림</button></div>
    <p class="muted">알림이 늦게 오면: 휴대폰 설정 → 애플리케이션 → Chrome → 배터리 → <b>제한 없음</b>으로 바꿔주세요.</p></div>

  <div class="card"><h2>📁 프로젝트</h2>
    ${projects.map((p) => `<div class="row" style="margin-top:8px">
      <input type="text" class="grow" value="${esc(p.name)}" data-rename="${p.id}" ${p.archived ? 'style="color:#999"' : ""}>
      <button class="btn small" data-arch="${p.id}">${p.archived ? "다시 사용" : "숨김"}</button>
      <button class="btn small danger" data-delp="${p.id}">삭제</button></div>`).join("") || `<p class="muted">아직 없어요.</p>`}
    <label>여러 개 한 번에 추가 (한 줄에 하나)</label>
    <textarea id="s_newp" placeholder="압력센서 W/B&#10;브레이크 압력센서 Sample"></textarea>
    <button class="btn primary block" style="margin-top:8px" id="s_addp">추가</button>
    <p class="muted">일지가 있는 프로젝트는 삭제 대신 '숨김'을 쓰세요. 숨겨도 지난 일지와 보고서에는 남아요.</p></div>

  <div class="card"><h2>🌴 휴무일</h2>
    <div class="row"><input id="s_offd" type="date" class="grow" value="${today()}"><input id="s_offr" type="text" class="grow" placeholder="사유 (연차/휴일/출장)" value="연차">
      <button class="btn primary" id="s_addoff">추가</button></div>
    ${(offs || []).map((o) => `<div class="row between" style="margin-top:8px"><span>${o.off_date} (${WD[parse(o.off_date).getDay()]}) · ${esc(o.reason)}</span>
      <button class="btn small danger" data-deloff="${o.off_date}">취소</button></div>`).join("")}</div>

  <div class="card"><h2>🌙 화면</h2>
    <div class="chips" id="s_theme">${[["dark", "어둡게"], ["light", "밝게"], ["auto", "폰 설정 따라가기"]].map(([k, n]) =>
      `<button class="chip ${getTheme() === k ? "on" : ""}" data-theme="${k}">${n}</button>`).join("")}</div></div>

  <div class="card"><h2>기타</h2>
    ${installPrompt ? `<button class="btn block" id="s_install">📲 홈 화면에 설치</button>` : `<p class="muted">홈 화면 설치: Chrome 메뉴(⋮) → '홈 화면에 추가' 또는 '앱 설치'</p>`}
    <a class="btn block" style="margin-top:8px" href="tcard.html">🧪 T-card (시험판)</a>
    <button class="btn block" style="margin-top:8px" id="s_backup">💾 전체 백업 다운로드 (JSON)</button>
    <p class="muted" style="margin-top:12px">${esc(user.email)}</p>
    <button class="btn danger block" id="s_logout">로그아웃</button></div>`;

  $$("#s_theme .chip").forEach((c) => (c.onclick = () => {
    localStorage.setItem("theme", c.dataset.theme); applyTheme();
    $$("#s_theme .chip").forEach((x) => x.classList.toggle("on", x === c));
  }));
  $("#s_push").onclick = async () => { try { await enablePush(); toast("알림을 켰어요 🔔"); renderSettings(); } catch (e) { fail(e); } };
  $("#s_test").onclick = async () => {
    try {
      if (Notification.permission !== "granted" && (await Notification.requestPermission()) !== "granted") return toast("알림 권한이 필요해요");
      const r = await navigator.serviceWorker.ready;
      await r.showNotification("📝 테스트 알림", { body: "이렇게 알림이 와요.", icon: "icons/icon-192.png", data: { url: "./#/write" } });
    } catch (e) { fail(e); }
  };
  $$("[data-rename]").forEach((inp) => (inp.onchange = async () => {
    const name = inp.value.trim(); if (!name) return;
    const { error } = await sb.from("projects").update({ name }).eq("id", inp.dataset.rename);
    error ? fail(error) : toast("이름을 바꿨어요");
  }));
  $$("[data-arch]").forEach((b) => (b.onclick = async () => {
    const p = projects.find((x) => x.id === b.dataset.arch);
    const { error } = await sb.from("projects").update({ archived: !p.archived }).eq("id", p.id);
    if (error) return fail(error); await loadProjects(); renderSettings();
  }));
  $$("[data-delp]").forEach((b) => (b.onclick = async () => {
    if (!(await confirmDialog({ title: "이 프로젝트를 삭제할까요?", ok: "삭제", danger: true }))) return;
    const { error } = await sb.from("projects").delete().eq("id", b.dataset.delp);
    if (error) return toast(error.code === "23503" ? "일지가 있는 프로젝트라 삭제할 수 없어요. '숨김'을 쓰세요." : error.message, 4000);
    await loadProjects(); renderSettings();
  }));
  $("#s_addp").onclick = async () => {
    const names = lines($("#s_newp").value); if (!names.length) return;
    const base = projects.length;
    const { error } = await sb.from("projects").insert(names.map((name, i) => ({ name, sort: base + i })));
    if (error) return fail(error); toast(`${names.length}개 추가했어요`); await loadProjects(); renderSettings();
  };
  $("#s_addoff").onclick = async () => {
    try { await setDayOff($("#s_offd").value, $("#s_offr").value.trim() || "휴무"); toast("휴무일을 추가했어요"); renderSettings(); } catch (e) { fail(e); }
  };
  $$("[data-deloff]").forEach((b) => (b.onclick = async () => {
    const { error } = await sb.from("day_off").delete().eq("off_date", b.dataset.deloff);
    if (error) return fail(error); renderSettings();
  }));
  if ($("#s_install")) $("#s_install").onclick = async () => { installPrompt.prompt(); installPrompt = null; };
  $("#s_backup").onclick = backup;
  $("#s_logout").onclick = () => { localStorage.removeItem("projects"); projects = []; projectsFresh = false; sb.auth.signOut(); };
}

async function enablePush() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error("이 브라우저는 푸시 알림을 지원하지 않아요 (Chrome 권장)");
  if ((await Notification.requestPermission()) !== "granted") throw new Error("알림 권한이 거부됐어요");
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID_PUBLIC_KEY) });
  const j = sub.toJSON();
  const { error } = await sb.from("push_subs").upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }, { onConflict: "endpoint" });
  if (error) throw error;
}
function b64ToBytes(b64) {
  const s = (b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}
async function backup() {
  try {
    const [p, e, ph, o] = await Promise.all(["projects", "entries", "photos", "day_off"].map((t) => sb.from(t).select("*")));
    const blob = new Blob([JSON.stringify({ exported_at: new Date().toISOString(), projects: p.data, entries: e.data, photos: ph.data, day_off: o.data }, null, 2)], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `업무일지_백업_${today()}.json`; a.click();
  } catch (err) { fail(err); }
}

init();
