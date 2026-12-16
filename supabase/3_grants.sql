-- =========================================================
-- 로그인한 사용자에게 테이블 사용 권한 주기
-- (새 Supabase 프로젝트는 표를 만들어도 앱에서 쓸 권한이 자동으로 안 생김)
-- 본인 데이터만 보이게 하는 보안 규칙(RLS)은 그대로 유지됨
-- 통째로 SQL Editor 에 붙여넣고 Run
-- =========================================================
grant usage on schema public to authenticated;
grant select, insert, update, delete on
  public.projects, public.entries, public.photos, public.day_off, public.push_subs
  to authenticated;
