begin;

create table if not exists public.monthly_recommendations (
  position integer primary key check (position between 1 and 6),
  book_id text not null unique references public.books(id) on delete cascade
);

alter table public.monthly_recommendations enable row level security;

revoke all on table public.monthly_recommendations from public, anon, authenticated;
grant select on table public.monthly_recommendations to anon, authenticated;

drop policy if exists "visitors view monthly recommendations" on public.monthly_recommendations;
-- The catalog may still be on the schema that predates book archiving.
create policy "visitors view monthly recommendations"
  on public.monthly_recommendations for select to anon, authenticated
  using (
    exists (
      select 1 from public.books as book
      where book.id = monthly_recommendations.book_id and (to_jsonb(book)->>'archived_at') is null
    )
  );

create or replace function public.set_monthly_recommendations(p_book_ids text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  matched_count integer;
begin
  if not public.is_admin() then
    raise exception '관리자만 추천도서를 설정할 수 있습니다.' using errcode = '42501';
  end if;

  if p_book_ids is null or cardinality(p_book_ids) > 6 or coalesce(array_ndims(p_book_ids), 1) <> 1 then
    raise exception '추천도서는 최대 6권까지 선택할 수 있습니다.' using errcode = '22023';
  end if;

  if (select count(distinct book_id) from unnest(p_book_ids) as chosen(book_id) where btrim(book_id) <> '')
    <> cardinality(p_book_ids) then
    raise exception '추천도서는 중복 없이 선택해 주세요.' using errcode = '22023';
  end if;

  -- Serialize list replacements while allowing readers to see the last committed list.
  lock table public.monthly_recommendations in share row exclusive mode;

  perform book.id from public.books as book
  where book.id = any(p_book_ids) and (to_jsonb(book)->>'archived_at') is null
  order by book.id
  for share;
  get diagnostics matched_count = row_count;
  if matched_count <> cardinality(p_book_ids) then
    raise exception '선택한 도서 중 이용할 수 없는 도서가 있습니다.' using errcode = '22023';
  end if;

  delete from public.monthly_recommendations;
  insert into public.monthly_recommendations (position, book_id)
  select chosen.position, chosen.book_id
  from unnest(p_book_ids) with ordinality as chosen(book_id, position);
end;
$$;

revoke all on function public.set_monthly_recommendations(text[]) from public, anon, authenticated;
grant execute on function public.set_monthly_recommendations(text[]) to authenticated;

commit;
