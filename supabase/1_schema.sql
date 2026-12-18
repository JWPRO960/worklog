-- =========================================================
-- 업무일지 앱 - Supabase 스키마
-- Supabase 대시보드 > SQL Editor 에 통째로 붙여넣고 Run
-- =========================================================

-- 프로젝트 목록
create table if not exists public.projects (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  name        text not null,
  sort        int  not null default 0,
  archived    boolean not null default false,
  created_at  timestamptz not null default now()
);

-- 업무일지 (업무 1건 = 1장, 프로젝트 1개)
create table if not exists public.entries (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  project_id  uuid not null references public.projects on delete restrict,
  work_date   date not null,
  title       text not null,
  did         text not null default '',   -- 한 일 (줄마다 항목)
  status      text not null default '진행중', -- 진행중/완료/보류/대기
  progress    text not null default '',   -- 진행사항 메모
  result      text not null default '',   -- 결과
  detail      text not null default '',   -- 내용 (결과 아래)
  issue       text not null default '',   -- 특이사항
  next_todo   text not null default '',   -- 다음 할 일
  starred     boolean not null default false, -- ★ 보고 포함
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists entries_user_date on public.entries (user_id, work_date);

-- 사진 (원본은 Storage, 주석은 annotations 에 따로 저장)
create table if not exists public.photos (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  entry_id    uuid not null references public.entries on delete cascade,
  path        text not null,
  caption     text not null default '',
  sort        int  not null default 0,
  annotations jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists photos_entry on public.photos (entry_id);

-- 휴무일 (연차/휴일/출장 등 → 일지 안 써도 됨)
create table if not exists public.day_off (
  user_id   uuid not null default auth.uid() references auth.users on delete cascade,
  off_date  date not null,
  reason    text not null default '휴무',
  primary key (user_id, off_date)
);

-- 푸시 알림 구독 정보 (폰/PC 브라우저별)
create table if not exists public.push_subs (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  created_at  timestamptz not null default now()
);

-- ---------- 보안: 본인 데이터만 접근 ----------
alter table public.projects  enable row level security;
alter table public.entries   enable row level security;
alter table public.photos    enable row level security;
alter table public.day_off   enable row level security;
alter table public.push_subs enable row level security;

do $$
declare t text;
begin
  foreach t in array array['projects','entries','photos','day_off','push_subs'] loop
    execute format('drop policy if exists own_rows on public.%I', t);
    execute format(
      'create policy own_rows on public.%I for all to authenticated
         using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
end $$;

-- ---------- 로그인 사용자에게 테이블 권한 (새 프로젝트는 자동 부여 안 됨) ----------
grant usage on schema public to authenticated;
grant select, insert, update, delete on
  public.projects, public.entries, public.photos, public.day_off, public.push_subs
  to authenticated;
grant usage on schema public to service_role;
grant select, insert, update, delete on
  public.projects, public.entries, public.photos, public.day_off, public.push_subs
  to service_role;

-- ---------- 사진 저장소 (비공개) ----------
insert into storage.buckets (id, name, public)
values ('photos', 'photos', false)
on conflict (id) do nothing;

drop policy if exists photos_own on storage.objects;
create policy photos_own on storage.objects for all to authenticated
  using      (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
