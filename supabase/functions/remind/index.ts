// 업무일지 알림 발송 함수 (Supabase Edge Function, 이름: remind)
// pg_cron 이 평일 16:00 / 17:00 (오늘 확인), 다음 날 08:30 (전 근무일 확인)에 호출합니다.
// 주말·공휴일(holidays.json)에는 보내지 않고, 아침 독촉은 공휴일을 건너뛴 직전 근무일을 확인합니다.
// 필요한 Secrets: CRON_SECRET, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const env = (k: string) => Deno.env.get(k) ?? "";

function kstToday(): Date {
  const now = new Date(Date.now() + 9 * 3600 * 1000); // UTC → KST
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}
const ymd = (d: Date) => d.toISOString().slice(0, 10);

// 공휴일: 앱 사이트의 holidays.json 을 같이 씀 (매년 그 파일만 바꾸면 됨)
const HOLIDAY_URL = "https://jwpro960.github.io/worklog/holidays.json";
async function loadHolidays(): Promise<Record<string, string>> {
  try {
    const r = await fetch(HOLIDAY_URL, { signal: AbortSignal.timeout(5000) });
    return (await r.json()).holidays ?? {};
  } catch { return {}; } // 못 받아오면 공휴일 없이 진행 (알림이 빠지는 것보다 나음)
}
const isWorkday = (d: Date, hol: Record<string, string>) =>
  d.getUTCDay() !== 0 && d.getUTCDay() !== 6 && !hol[ymd(d)];
function prevWorkday(d: Date, hol: Record<string, string>): Date {
  const x = new Date(d);
  do { x.setUTCDate(x.getUTCDate() - 1); } while (!isWorkday(x, hol));
  return x;
}

Deno.serve(async (req) => {
  if (req.headers.get("x-cron-secret") !== env("CRON_SECRET")) {
    return new Response("forbidden", { status: 403 });
  }
  const body = await req.json().catch(() => ({}));
  const kind: "today" | "yesterday" = body.kind === "yesterday" ? "yesterday" : "today";

  const today = kstToday();
  const hol = await loadHolidays();
  // 오늘이 주말·공휴일이면: 오늘 알림 없음, 아침 독촉도 없음 (쉬는 날 아침엔 안 울림)
  if (!isWorkday(today, hol)) {
    return Response.json({ skipped: hol[ymd(today)] ?? "weekend" });
  }
  const target = kind === "today" ? today : prevWorkday(today, hol);
  const day = ymd(target);

  const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
  webpush.setVapidDetails(env("VAPID_SUBJECT"), env("VAPID_PUBLIC_KEY"), env("VAPID_PRIVATE_KEY"));

  const { data: subs, error } = await sb.from("push_subs").select("*");
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const users = [...new Set((subs ?? []).map((s) => s.user_id))];
  const results: Record<string, string> = {};

  for (const uid of users) {
    const [{ count }, { data: off }] = await Promise.all([
      sb.from("entries").select("id", { count: "exact", head: true }).eq("user_id", uid).eq("work_date", day),
      sb.from("day_off").select("off_date").eq("user_id", uid).eq("off_date", day).maybeSingle(),
    ]);
    if ((count ?? 0) > 0 || off) { results[uid] = "ok"; continue; }

    const mmdd = `${day.slice(5, 7)}.${day.slice(8, 10)}`;
    const payload = JSON.stringify(
      kind === "today"
        ? { title: "📝 오늘 업무일지 아직 안 썼어요", body: `${mmdd} 일지를 지금 작성하세요.`, url: "./#/write" }
        : { title: "⚠️ 일지가 비어 있어요", body: `${mmdd} 일지가 없어요. 비어 있으면 보고서를 만들 수 없어요.`, url: `./#/write?date=${day}` },
    );

    for (const s of (subs ?? []).filter((s) => s.user_id === uid)) {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600 });
        results[uid] = "sent";
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await sb.from("push_subs").delete().eq("id", s.id); // 만료된 구독 정리
        results[uid] = `fail ${code ?? ""}`;
      }
    }
  }
  return Response.json({ kind, day, results });
});
