-- Run ONLY in a NEW, empty competition Supabase project, never production.
begin;
create table public.competition_control (
  id integer primary key check (id = 1),
  window_start timestamptz not null default now(),
  reads integer not null default 0,
  writes integer not null default 0,
  enabled boolean not null default true
);
insert into public.competition_control(id) values (1);
create table public.competition_books (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  author text not null check (char_length(btrim(author)) between 1 and 80),
  description text not null default '' check (char_length(description) <= 1000),
  updated_at timestamptz not null default now()
);
create table public.competition_events (
  id bigint generated always as identity primary key,
  action text not null,
  before_book jsonb,
  after_book jsonb,
  created_at timestamptz not null default now()
);
alter table public.competition_control enable row level security;
alter table public.competition_books enable row level security;
alter table public.competition_events enable row level security;
revoke all on public.competition_control, public.competition_books, public.competition_events from public, anon, authenticated;

create function public.competition_catalog(p_action text, p_book jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
set lock_timeout = '1s'
as $$
declare
  control public.competition_control%rowtype;
  old_book jsonb;
  new_book jsonb;
  event_id bigint;
begin
  -- Serialize the quota and writes across ALL serverless instances.
  select * into control from public.competition_control where id = 1 for update;
  if not found or not control.enabled then
    return jsonb_build_object('status', 503, 'message', '대회가 일시 중지되었습니다.');
  end if;
  if control.window_start <= now() - interval '1 minute' then
    update public.competition_control set window_start = now(), reads = 0, writes = 0 where id = 1;
    control.reads := 0;
    control.writes := 0;
  end if;
  if p_action = 'list' then
    if control.reads >= 120 then
      return jsonb_build_object('status', 429, 'message', '전체 조회 한도입니다. 잠시 후 다시 시도하세요.');
    end if;
    update public.competition_control set reads = reads + 1 where id = 1;
    return jsonb_build_object('status', 200, 'books', coalesce(
      (select jsonb_agg(to_jsonb(b) order by b.updated_at desc, b.id) from public.competition_books b), '[]'::jsonb));
  end if;
  if p_action not in ('create', 'update') or p_action is null then
    return jsonb_build_object('status', 400, 'message', '지원하지 않는 작업입니다.');
  end if;
  if control.writes >= 30 then
    return jsonb_build_object('status', 429, 'message', '전체 변경 한도입니다. 잠시 후 다시 시도하세요.');
  end if;
  update public.competition_control set writes = writes + 1 where id = 1;
  if p_action = 'create' then
    if (select count(*) from public.competition_books) >= 100 then
      return jsonb_build_object('status', 409, 'message', '도서는 최대 100권까지 등록할 수 있습니다.');
    end if;
    insert into public.competition_books(title, author, description)
      values (p_book->>'title', p_book->>'author', p_book->>'description')
      returning to_jsonb(competition_books.*) into new_book;
  else
    select to_jsonb(b) into old_book from public.competition_books b where id = (p_book->>'id')::uuid;
    if old_book is null then
      return jsonb_build_object('status', 404, 'message', '도서를 찾을 수 없습니다.');
    end if;
    update public.competition_books set title = p_book->>'title', author = p_book->>'author',
      description = p_book->>'description', updated_at = now() where id = (p_book->>'id')::uuid
      returning to_jsonb(competition_books.*) into new_book;
  end if;
  insert into public.competition_events(action, before_book, after_book)
    values (p_action, old_book, new_book) returning id into event_id;
  delete from public.competition_events where id <= event_id - 500;
  return jsonb_build_object('status', 200, 'book', new_book);
end;
$$;
revoke all on function public.competition_catalog(text, jsonb) from public, anon, authenticated;
grant execute on function public.competition_catalog(text, jsonb) to service_role;
insert into public.competition_books(title, author, description) values
  ('처음 만나는 도서관', '대회 운영팀', '참가자가 추가·수정할 수 있는 대회용 가상 도서입니다.'),
  ('웹 보안 입문', '대회 운영팀', '도서 등록과 수정의 권한 검사를 점검해 보세요.');
commit;
