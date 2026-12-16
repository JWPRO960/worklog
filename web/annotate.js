// 사진 주석: 그리기(화면·PPT 공용) + PC 편집 화면 + 보기 화면
// 주석은 원본 사진을 바꾸지 않고 photos.annotations(jsonb)에 "그림 정보"로 저장.
// 좌표는 사진 크기에 대한 비율(0~1)이라 해상도와 상관없이 같은 자리에 그려짐.
//  arrow/box/circle: {t, c, a:[x,y], b:[x,y]}
//  text: {t, c, a, s}   num: {t, c, a, n}   dim(치수선): {t, c, a, b, s}
//  zoom(확대원): {t, c, a:원래 중심, r:원래 반지름(긴 변 비율), b:확대 중심, k:배율}

export const COLORS = [["#E53935", "빨강"], ["#FFB300", "노랑"], ["#1E88E5", "파랑"], ["#FFFFFF", "흰색"]];

/* ---------- 그리기 ---------- */
export function drawAnnotations(ctx, img, anns, W, H) {
  ctx.drawImage(img, 0, 0, W, H);
  const M = Math.max(W, H), S = M / 1000; // 굵기·글자 크기 기준
  const P = ([x, y]) => [x * W, y * H];
  // 1) 확대원 안쪽 (원본 사진만 확대)
  for (const z of anns) if (z.t === "zoom") {
    const [sx, sy] = P(z.a), [tx, ty] = P(z.b), R = z.r * M * z.k;
    ctx.save(); ctx.beginPath(); ctx.arc(tx, ty, R, 0, Math.PI * 2); ctx.clip();
    ctx.drawImage(img, tx - sx * z.k, ty - sy * z.k, W * z.k, H * z.k);
    ctx.restore();
  }
  // 2) 도형
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  for (const s of anns) {
    ctx.strokeStyle = ctx.fillStyle = s.c; ctx.lineWidth = 5 * S;
    if (s.t === "arrow") { const [ax, ay] = P(s.a), [bx, by] = P(s.b); line(ctx, ax, ay, bx, by); head(ctx, ax, ay, bx, by, 22 * S); }
    else if (s.t === "box") { const [ax, ay] = P(s.a), [bx, by] = P(s.b); ctx.strokeRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay)); }
    else if (s.t === "circle") {
      const [ax, ay] = P(s.a), [bx, by] = P(s.b);
      ctx.beginPath(); ctx.ellipse((ax + bx) / 2, (ay + by) / 2, Math.abs(bx - ax) / 2 || 1, Math.abs(by - ay) / 2 || 1, 0, 0, Math.PI * 2); ctx.stroke();
    }
    else if (s.t === "text") { const [x, y] = P(s.a); label(ctx, s.s, x, y, 40 * S, s.c, "left"); }
    else if (s.t === "num") {
      const [x, y] = P(s.a), r = 24 * S;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = 3 * S; ctx.strokeStyle = "#fff"; ctx.stroke();
      ctx.fillStyle = s.c === "#FFFFFF" || s.c === "#FFB300" ? "#111" : "#fff";
      ctx.font = `700 ${28 * S}px "Malgun Gothic", sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(String(s.n), x, y + S);
    }
    else if (s.t === "dim") {
      const [ax, ay] = P(s.a), [bx, by] = P(s.b), len = Math.hypot(bx - ax, by - ay) || 1;
      const nx = -(by - ay) / len, ny = (bx - ax) / len, T = 16 * S; // 수직 방향
      ctx.lineWidth = 3.5 * S;
      line(ctx, ax, ay, bx, by);
      line(ctx, ax - nx * T, ay - ny * T, ax + nx * T, ay + ny * T); // 양 끝 눈금
      line(ctx, bx - nx * T, by - ny * T, bx + nx * T, by + ny * T);
      head(ctx, bx, by, ax, ay, 16 * S); head(ctx, ax, ay, bx, by, 16 * S);
      if (s.s) {
        const up = ny > 0 ? -1 : 1; // 글자는 선의 위쪽에
        label(ctx, s.s, (ax + bx) / 2 + nx * up * 30 * S, (ay + by) / 2 + ny * up * 30 * S, 34 * S, s.c, "center");
      }
    }
    else if (s.t === "zoom") {
      const [sx, sy] = P(s.a), [tx, ty] = P(s.b), r = s.r * M, R = r * s.k;
      ctx.lineWidth = 3.5 * S;
      ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.stroke();
      const d = Math.hypot(tx - sx, ty - sy) || 1, ux = (tx - sx) / d, uy = (ty - sy) / d;
      if (d > r + R) { ctx.setLineDash([10 * S, 8 * S]); line(ctx, sx + ux * r, sy + uy * r, tx - ux * R, ty - uy * R); ctx.setLineDash([]); }
      ctx.lineWidth = 6 * S; ctx.beginPath(); ctx.arc(tx, ty, R, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = s.c; ctx.font = `700 ${26 * S}px "Malgun Gothic", sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "top";
      label(ctx, `×${Math.round(s.k * 10) / 10}`, tx, ty + R + 8 * S, 26 * S, s.c, "center", "top");
    }
  }
}
function line(ctx, ax, ay, bx, by) { ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke(); }
function head(ctx, ax, ay, bx, by, size) { // b 끝에 화살촉
  const ang = Math.atan2(by - ay, bx - ax);
  ctx.beginPath(); ctx.moveTo(bx, by);
  ctx.lineTo(bx - size * Math.cos(ang - 0.45), by - size * Math.sin(ang - 0.45));
  ctx.lineTo(bx - size * Math.cos(ang + 0.45), by - size * Math.sin(ang + 0.45));
  ctx.closePath(); ctx.fill();
}
function label(ctx, text, x, y, size, color, align, base = "middle") { // 어떤 배경에서도 보이게 검은 테두리
  ctx.font = `700 ${size}px "Malgun Gothic", sans-serif`; ctx.textAlign = align; ctx.textBaseline = base;
  ctx.lineWidth = size / 5; ctx.strokeStyle = color === "#FFFFFF" || color === "#FFB300" ? "rgba(0,0,0,.85)" : "#fff";
  ctx.strokeText(text, x, y); ctx.fillStyle = color; ctx.fillText(text, x, y);
}

/* ---------- 사진 불러오기 / 합성 ---------- */
const imgCache = new Map();
export function loadImage(url) {
  if (imgCache.has(url)) return imgCache.get(url);
  const p = (async () => {
    // 서명 주소는 fetch로 받아야 캔버스에서 내보내기가 막히지 않음
    const src = url.startsWith("blob:") || url.startsWith("data:") ? url : URL.createObjectURL(await (await fetch(url)).blob());
    const img = new Image(); img.src = src; await img.decode(); return img;
  })();
  p.catch(() => imgCache.delete(url));
  imgCache.set(url, p);
  return p;
}
// 주석을 입힌 JPEG (max: 긴 변 최대 픽셀)
export async function composite(url, anns, max = 1600) {
  const img = await loadImage(url);
  const sc = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const W = Math.round(img.naturalWidth * sc), H = Math.round(img.naturalHeight * sc);
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  drawAnnotations(cv.getContext("2d"), img, anns || [], W, H);
  return { data: cv.toDataURL("image/jpeg", 0.88), w: W, h: H };
}
export const hasAnn = (p) => Array.isArray(p.annotations) && p.annotations.length > 0;

/* ---------- 공통 모달 ---------- */
function modal(html) {
  const m = document.createElement("div"); m.className = "ann-modal"; m.innerHTML = html;
  document.body.appendChild(m); document.body.style.overflow = "hidden";
  return { m, close: () => { m.remove(); document.body.style.overflow = ""; } };
}

/* ---------- 보기 (폰·PC) ---------- */
export async function openViewer({ url, annotations, caption, canEdit, onEdit }) {
  let showAnn = true;
  const { m, close } = modal(`<div class="ann-box view">
    <div class="ann-bar"><b class="ann-cap"></b><span class="grow"></span>
      ${hasAnn({ annotations }) ? `<button class="btn small" data-a="toggle">원본 보기</button>` : ""}
      ${canEdit ? `<button class="btn small primary" data-a="edit">✏️ 주석 달기</button>` : ""}
      <button class="btn small" data-a="close">닫기</button></div>
    <div class="ann-stage"><canvas></canvas></div></div>`);
  m.querySelector(".ann-cap").textContent = caption || "";
  const cv = m.querySelector("canvas");
  const img = await loadImage(url).catch(() => null);
  const paint = () => {
    if (!img) return;
    const st = m.querySelector(".ann-stage"), sc = Math.min(st.clientWidth / img.naturalWidth, st.clientHeight / img.naturalHeight, 2);
    const dpr = window.devicePixelRatio || 1, W = img.naturalWidth * sc, H = img.naturalHeight * sc;
    cv.style.width = W + "px"; cv.style.height = H + "px"; cv.width = W * dpr; cv.height = H * dpr;
    drawAnnotations(cv.getContext("2d"), img, showAnn ? annotations || [] : [], cv.width, cv.height);
  };
  paint();
  m.onclick = (e) => {
    const a = e.target.dataset.a;
    if (a === "close" || e.target === m) close();
    else if (a === "toggle") { showAnn = !showAnn; e.target.textContent = showAnn ? "원본 보기" : "주석 보기"; paint(); }
    else if (a === "edit") { close(); onEdit(); }
  };
}

/* ---------- 편집 (PC) ---------- */
const TOOLS = [["arrow", "↗ 화살표"], ["box", "▭ 박스"], ["circle", "◯ 원"], ["text", "T 글자"], ["num", "① 번호"], ["dim", "↔ 치수선"], ["zoom", "🔍 확대원"]];
const HINT = {
  arrow: "드래그: 시작점 → 가리킬 곳", box: "드래그해서 박스", circle: "드래그해서 원", text: "글자를 넣을 곳 클릭",
  num: "클릭할 때마다 ①②③ 순서로", dim: "한 번에 드래그해서 긋기 → 바로 치수 입력 (예: 7.8mm, Enter) · 수평·수직은 자동으로 곧게, Alt 누르면 자유롭게",
  zoom: "① 확대할 부분을 드래그(중심→바깥) ② 크게 보여줄 위치 클릭 · 휠로 배율 조절",
};
// 저장하면 새 주석 배열, 취소하면 null
export function openEditor({ url, annotations, caption }) {
  return new Promise(async (resolve) => {
    const anns = structuredClone(annotations || []);
    let tool = "arrow", color = COLORS[0][0], drag = null, pendingZoom = null, mouse = null;
    const { m, close } = modal(`<div class="ann-box edit">
      <div class="ann-bar">
        ${TOOLS.map(([t, l]) => `<button class="btn small tool" data-t="${t}">${l}</button>`).join("")}
        <span class="ann-sep"></span>
        ${COLORS.map(([c, n]) => `<button class="ann-sw" data-c="${c}" title="${n}" style="background:${c}"></button>`).join("")}
        <span class="ann-sep"></span>
        <button class="btn small" data-a="undo" title="Ctrl+Z">↶ 되돌리기</button>
        <button class="btn small" data-a="clear">모두 지우기</button>
        <span class="grow"></span>
        <button class="btn small" data-a="cancel">취소</button>
        <button class="btn small primary" data-a="save">저장</button></div>
      <div class="ann-hint"></div>
      <div class="ann-stage"><canvas style="cursor:crosshair;touch-action:none"></canvas></div>
      <div class="ann-hint ann-cap2"></div></div>`);
    m.querySelector(".ann-cap2").textContent = caption ? "캡션: " + caption : "";
    const cv = m.querySelector("canvas"), ctx = cv.getContext("2d");
    const img = await loadImage(url);
    let W = 0, H = 0;
    const fit = () => {
      const st = m.querySelector(".ann-stage"), sc = Math.min(st.clientWidth / img.naturalWidth, st.clientHeight / img.naturalHeight);
      const dpr = window.devicePixelRatio || 1;
      cv.style.width = img.naturalWidth * sc + "px"; cv.style.height = img.naturalHeight * sc + "px";
      W = cv.width = Math.round(img.naturalWidth * sc * dpr); H = cv.height = Math.round(img.naturalHeight * sc * dpr);
      paint();
    };
    const paint = () => {
      const list = [...anns];
      if (drag?.shape) list.push(drag.shape);
      if (pendingZoom && mouse) list.push({ ...pendingZoom, b: mouse });
      drawAnnotations(ctx, img, list, W, H);
    };
    const pos = (e) => { const r = cv.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]; };
    const M = () => Math.max(W, H);
    // 팝업(prompt) 대신 그 자리에 입력칸을 띄움 (Enter: 확인, Esc: 비우기)
    const askInline = (pt, placeholder) => new Promise((res) => {
      const r = cv.getBoundingClientRect();
      const inp = document.createElement("input");
      inp.className = "ann-inline"; inp.placeholder = placeholder;
      inp.style.left = r.left + pt[0] * r.width + "px"; inp.style.top = r.top + pt[1] * r.height + "px";
      m.appendChild(inp); setTimeout(() => inp.focus(), 0);
      let done = false;
      const end = (v) => { if (done) return; done = true; inp.remove(); res(v); };
      inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Enter") end(inp.value.trim()); else if (e.key === "Escape") end(""); };
      inp.onblur = () => end(inp.value.trim());
    });
    // 수평·수직에 가까우면 곧게 맞춤 (Alt 누르면 자유롭게)
    const snap = (a, b, free) => {
      if (free) return b;
      const dx = (b[0] - a[0]) * W, dy = (b[1] - a[1]) * H, ang = Math.abs(Math.atan2(dy, dx) * 180 / Math.PI);
      if (ang < 7 || ang > 173) return [b[0], a[1]];
      if (Math.abs(ang - 90) < 7) return [a[0], b[1]];
      return b;
    };
    const setTool = (t) => {
      tool = t; pendingZoom = null;
      m.querySelectorAll(".tool").forEach((b) => b.classList.toggle("on", b.dataset.t === t));
      m.querySelector(".ann-hint").textContent = HINT[t];
      paint();
    };
    const setColor = (c) => { color = c; m.querySelectorAll(".ann-sw").forEach((b) => b.classList.toggle("on", b.dataset.c === c)); };
    setTool("arrow"); setColor(color);

    cv.onpointerdown = (e) => {
      const p = pos(e);
      if (pendingZoom) { anns.push({ ...pendingZoom, b: p }); pendingZoom = null; m.querySelector(".ann-hint").textContent = HINT.zoom; paint(); return; }
      if (tool === "text") {
        const c = color;
        askInline(p, "글자 입력 후 Enter").then((s) => { if (s) anns.push({ t: "text", c, a: p, s }); paint(); });
        return;
      }
      if (tool === "num") { const n = Math.max(0, ...anns.filter((x) => x.t === "num").map((x) => x.n)) + 1; anns.push({ t: "num", c: color, a: p, n }); paint(); return; }
      drag = { a: p }; cv.setPointerCapture(e.pointerId);
    };
    cv.onpointermove = (e) => {
      const p = pos(e); mouse = p;
      if (pendingZoom) return paint();
      if (!drag) return;
      if (tool === "zoom") {
        const r = Math.hypot((p[0] - drag.a[0]) * W, (p[1] - drag.a[1]) * H) / M();
        drag.shape = { t: "zoom", c: color, a: drag.a, r, b: drag.a, k: 1 }; // 끄는 동안은 원래 크기 원만
      } else drag.shape = { t: tool, c: color, a: drag.a, b: tool === "dim" || tool === "arrow" ? snap(drag.a, p, e.altKey) : p };
      paint();
    };
    cv.onpointerup = () => {
      if (!drag) return;
      const s = drag.shape; drag = null;
      if (!s) return paint();
      if (s.t === "zoom") {
        if (s.r * M() < 6) return paint();
        const k = Math.min(3, Math.max(1.5, 0.22 / s.r)); // 확대된 원이 사진의 대략 1/4 크기가 되게
        pendingZoom = { ...s, k };
        m.querySelector(".ann-hint").textContent = "② 크게 보여줄 위치를 클릭하세요 (휠: 배율 조절, Esc: 취소)";
        return paint();
      }
      const len = Math.hypot((s.b[0] - s.a[0]) * W, (s.b[1] - s.a[1]) * H);
      if (len < 6) return paint();
      anns.push(s); paint(); // 선은 바로 그어짐
      if (s.t === "dim") { // 이어서 가운데에 치수 입력칸
        s.s = "";
        askInline([(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2], "치수 (예: 7.8mm)").then((v) => { s.s = v; paint(); });
      }
    };
    cv.onwheel = (e) => {
      if (!pendingZoom) return;
      e.preventDefault();
      pendingZoom.k = Math.min(6, Math.max(1.2, pendingZoom.k * (e.deltaY < 0 ? 1.1 : 0.9)));
      paint();
    };
    const finish = (val) => { window.removeEventListener("resize", fit); document.removeEventListener("keydown", onKey); close(); resolve(val); };
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); anns.pop(); paint(); }
      else if (e.key === "Escape") { if (pendingZoom) { pendingZoom = null; setTool("zoom"); } }
    };
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", fit);
    m.onclick = (e) => {
      const t = e.target;
      if (t.dataset.t) setTool(t.dataset.t);
      else if (t.dataset.c) setColor(t.dataset.c);
      else if (t.dataset.a === "undo") { anns.pop(); paint(); }
      else if (t.dataset.a === "clear") { if (!anns.length || confirm("주석을 모두 지울까요?")) { anns.length = 0; paint(); } }
      else if (t.dataset.a === "cancel") { if (JSON.stringify(anns) === JSON.stringify(annotations || []) || confirm("저장하지 않고 닫을까요?")) finish(null); }
      else if (t.dataset.a === "save") finish(anns);
    };
    fit();
  });
}
