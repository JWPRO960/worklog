-- =========================================================
-- T-card (Traveler Card) 표 만들기 — 시험판
-- 여러 번 실행해도 안전. 양식 내용(회사 공정)은 여기 없음 → 별도 양식 SQL 로 넣음
-- =========================================================

-- 양식: 공정 목록 등은 steps(jsonb) 에 [{name, conds:[{name, unit, def}]}]
create table if not exists public.tc_templates (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  name        text not null,
  product     text not null default '',   -- 품명
  device      text not null default '',
  doc_no      text not null default '',   -- 문서번호
  steps       jsonb not null default '[]',
  materials   jsonb not null default '[]',
  defects     jsonb not null default '[]',
  sort        int  not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- LOT 카드: 만들 때 양식 공정을 복사해 둠(steps) → 양식을 고쳐도 지난 카드는 그대로
-- steps: [{name, conds:[...], rows:[{in_at, out_at, in_edit, out_edit, worker, in_qty, out_qty, mg, cv:{}}]}]
create table if not exists public.tc_lots (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users on delete cascade,
  template_id   uuid references public.tc_templates on delete set null,
  template_name text not null default '',
  product       text not null default '',
  lot_no        text not null default '',
  lot_seq       text not null default '',   -- LOT 번호 (예: SPS2606 - 2 의 2)
  device        text not null default '',
  remark        text not null default '',
  steps         jsonb not null default '[]',
  note          text not null default '',   -- 공정 특이사항
  status        text not null default 'draft', -- draft(진행중) / closed(마감)
  closed_at     timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists tc_lots_user on public.tc_lots (user_id, updated_at desc);

alter table public.tc_templates enable row level security;
alter table public.tc_lots      enable row level security;
drop policy if exists "own" on public.tc_templates;
drop policy if exists "own" on public.tc_lots;
create policy "own" on public.tc_templates for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own" on public.tc_lots      for all using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update, delete on public.tc_templates, public.tc_lots to authenticated;
notify pgrst, 'reload schema';
