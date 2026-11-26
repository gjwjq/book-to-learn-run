-- Competition project SQL Editor ONLY. Clears this round and its audit history.
begin;
select id from public.competition_control where id = 1 for update;
truncate public.competition_books, public.competition_events restart identity;
insert into public.competition_books(title, author, description) values
  ('처음 만나는 도서관', '대회 운영팀', '참가자가 추가·수정할 수 있는 대회용 가상 도서입니다.'),
  ('웹 보안 입문', '대회 운영팀', '도서 등록과 수정의 권한 검사를 점검해 보세요.');
update public.competition_control set reads = 0, writes = 0, window_start = now(), enabled = true where id = 1;
commit;
