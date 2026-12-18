-- 2026-12-18: 일지에 '내용' 칸 추가 (결과 아래)
-- Supabase → SQL Editor 에 붙여넣고 Run. 여러 번 실행해도 안전해요.
alter table public.entries add column if not exists detail text not null default '';
notify pgrst, 'reload schema';
