-- =========================================================
-- 알림 함수(서버)가 일지 작성 여부·알림 구독을 읽을 수 있게 권한 주기
-- service_role 은 서버 안에서만 쓰는 역할이라 앱 사용자에게는 영향 없음
-- 통째로 SQL Editor 에 붙여넣고 Run
-- =========================================================
grant usage on schema public to service_role;
grant select, insert, update, delete on
  public.projects, public.entries, public.photos, public.day_off, public.push_subs
  to service_role;
