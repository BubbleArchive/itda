-- 버블 아카이브: 졸업생 활동 기록함 (화면 연결 전)
--
-- 졸업생이 자소서·수상·대외활동·자격증 같은 기록을 모아 두는 화면의 저장소다. 기록과 설정의 모양은
-- BubbleArchive(버블 아카이브) 화면에 맞췄다. 서버 API는 app/api/bubble에 있고, 화면은 아직 연결하지 않았다 (docs/bubble-archive.md).
--
-- 테이블
--   activity_records  기록 (졸업생당 최대 bubble.record_max_count). id는 화면이 만든 문자열이고 본인 안에서만 겹치지 않으면 된다
--   bubble_settings   화면 설정 한 줄 (카테고리, 보기 방식, 버블 위치, 커리어 라운지 링크)
-- 저장소 버킷 bubble (비공개): <졸업생 uid>/<파일 id>.<확장자>. 원래 파일 이름은 경로에 넣지 않는다.
-- 함수 (모두 졸업생 본인 것만)
--   bubble_overview() → {settings, school_links, ai_enabled}
--   bubble_records(after) → [{id, data}] id 순서. 한 번에 약 2MB까지, 다음 쪽은 마지막 id를 after로
--   save_bubble_record(id, data) → {id, version}. 같은 내용이면 그대로(멱등). 오류: record_limit(detail=최대), invalid_input
--   delete_bubble_record(id) → {id, deleted}
--   save_bubble_settings(data) → {saved}
--   begin_ai_use / finish_ai_use: 용도 record_classify, record_match, essay_draft를 더한다
-- 권한: 본인만. 상담사와 관리자에게도 보이지 않는다.
-- 탈퇴·파기: 줄은 anonymize_graduate_extensions가 바로 지우고, 파일은 finish_erasures가 보관 기간 뒤에 지운다.

insert into public.settings (key, value, description) values
  ('bubble.record_max_count', '1000'::jsonb, '버블 아카이브: 졸업생당 기록 최대 개수 (임의 값)'),
  ('bubble.storage_max_mb', '300'::jsonb, '버블 아카이브: 졸업생당 첨부 파일 합계 MB (임의 값)'),
  ('bubble.ai_classify_daily_limit', '30'::jsonb, '버블 아카이브: AI 파일 분류 하루 횟수 (임의 값, KST 날짜 기준)'),
  ('bubble.ai_match_daily_limit', '10'::jsonb, '버블 아카이브: AI 소재 찾기 하루 횟수 (임의 값, KST 날짜 기준)'),
  ('bubble.ai_draft_daily_limit', '5'::jsonb, '버블 아카이브: AI 자기소개서 초안 하루 횟수 (임의 값, KST 날짜 기준)'),
  ('bubble.career_links', '{"q_rec": "", "q_prog": "", "q_cons": "", "q_job": "", "s_cp": "", "s_jp": "", "s_cm": "", "s_jd": "", "s_it": ""}'::jsonb,
   '버블 아카이브 커리어 라운지의 학교 링크 (http·https 주소). q_rec 추천채용, q_prog 진로취업 프로그램, q_cons 컨설턴트 상담, q_job 채용안내, s_cp CareePedia, s_jp 잡플래닛, s_cm 코멘토, s_jd AI 모의면접, s_it 진로검사. 비우면 q_prog·q_cons는 잇다 화면으로 간다')
on conflict (key) do nothing;

-- ═════════════ 1. 스키마 ═════════════

create table public.activity_records (
  graduate_id uuid not null references public.graduates (user_id) on delete cascade,
  id text not null check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  -- essay(자소서) contest(대회·공모전) activity(대외활동) certificate(자격증·어학) project(프로젝트) other(기타)
  kind text not null check (kind in ('essay', 'contest', 'activity', 'certificate', 'project', 'other')),
  title text not null check (char_length(title) between 1 and 300),
  year int check (year between 1900 and 2200),
  happened_on date,
  category text not null default '' check (char_length(category) <= 100), -- 졸업생이 만든 묶음
  tags text[] not null default '{}' check (cardinality(tags) <= 30),
  memo text not null default '' check (char_length(memo) <= 10000),
  summary text not null default '' check (char_length(summary) <= 2000),
  body_text text not null default '' check (char_length(body_text) <= 30000), -- 파일에서 뽑은 글자
  has_file boolean not null default false,
  file_name text not null default '' check (char_length(file_name) <= 300),
  file_size bigint not null default 0 check (file_size >= 0),
  file_type text not null default '' check (char_length(file_type) <= 200),
  file_id text check (file_id ~ '^[A-Za-z0-9-]{1,64}\.[a-z0-9]{2,5}$'), -- bubble 버킷 <uid>/ 아래 파일
  text_file_id text check (text_file_id ~ '^[A-Za-z0-9-]{1,64}\.[a-z0-9]{2,5}$'), -- 글자로 바꾼 사본(md)
  version int not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (graduate_id, id)
);

create table public.bubble_settings (
  graduate_id uuid primary key references public.graduates (user_id) on delete cascade,
  data jsonb not null check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 100000),
  updated_at timestamptz not null default now()
);

alter table public.activity_records enable row level security;
alter table public.bubble_settings enable row level security;
revoke all on table public.activity_records, public.bubble_settings from anon, authenticated;
grant select on table public.activity_records, public.bubble_settings to authenticated;
create policy activity_records_select_self on public.activity_records
  for select to authenticated using (graduate_id = (select auth.uid()));
create policy bubble_settings_select_self on public.bubble_settings
  for select to authenticated using (graduate_id = (select auth.uid()));

-- ═════════════ 2. 파일 저장소 ═════════════

insert into storage.buckets (id, name, public) values ('bubble', 'bubble', false) on conflict (id) do nothing;
-- html·svg는 받지 않는다 (열 때 스크립트가 돌 수 있음)
update storage.buckets
   set file_size_limit = 20971520,
       allowed_mime_types = array['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/heic', 'image/heif',
                                  'text/plain', 'text/markdown', 'text/csv', 'application/json',
                                  'video/mp4', 'video/webm', 'video/quicktime']
 where id = 'bubble';

-- 본인 파일 합계가 한도 안인가 (올리기 전 확인)
create function public.bubble_storage_has_room()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(coalesce((o.metadata ->> 'size')::bigint, 0)), 0)
         < public.staff_setting_int('bubble.storage_max_mb', 300)::bigint * 1048576
    from storage.objects o
   where o.bucket_id = 'bubble' and o.name like auth.uid()::text || '/%'
$$;

create policy bubble_files_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'bubble'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select public.current_user_role()) = 'graduate'
    and (select public.bubble_storage_has_room())
  );
create policy bubble_files_select_own on storage.objects
  for select to authenticated
  using (bucket_id = 'bubble' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy bubble_files_delete_own on storage.objects
  for delete to authenticated
  using (bucket_id = 'bubble' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ═════════════ 3. 화면이 부르는 함수 ═════════════

-- 기록 한 줄 → jsonb (칸 이름은 DB 그대로. 화면 모양으로는 lib/bubble/records.ts가 바꾼다)
create function public.activity_record_json(p_row public.activity_records)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select to_jsonb(p_row) - 'graduate_id' - 'id' - 'version' - 'created_at' - 'updated_at'
$$;

create function public.bubble_self()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if public.current_user_role() is distinct from 'graduate' then
    raise exception 'forbidden';
  end if;
  return auth.uid();
end;
$$;

create function public.bubble_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.bubble_self();
begin
  return jsonb_build_object(
    'settings', (select s.data from public.bubble_settings s where s.graduate_id = v_uid),
    'school_links', coalesce((select s.value from public.settings s where s.key = 'bubble.career_links'), '{}'::jsonb),
    'ai_enabled', public.feature_enabled('documents_ai')
  );
end;
$$;

create function public.bubble_records(p_after text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.bubble_self();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', x.id, 'data', x.data) order by x.id collate "C")
      from (select r.id, public.activity_record_json(r) as data,
                   sum(octet_length(r.body_text) + octet_length(r.memo) + 2000) over (order by r.id collate "C") as bytes
              from public.activity_records r
             where r.graduate_id = v_uid and (p_after is null or r.id collate "C" > p_after collate "C")) x
     where x.bytes <= 2000000), '[]'::jsonb);
end;
$$;

create function public.save_bubble_record(p_id text, p_data jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.documents_lock_self();
  v_new public.activity_records%rowtype;
  v_old public.activity_records%rowtype;
  v_max int := public.staff_setting_int('bubble.record_max_count', 1000);
  v_count int;
begin
  if p_id is null or p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'invalid_input' using detail = 'data';
  end if;
  select * into v_old from public.activity_records where graduate_id = v_uid and id = p_id;
  if not found then
    select count(*)::int into v_count from public.activity_records where graduate_id = v_uid;
    if v_count >= v_max then
      raise exception 'record_limit' using detail = v_max::text;
    end if;
  end if;

  begin
    v_new := jsonb_populate_record(null::public.activity_records, p_data - 'graduate_id' - 'id');
    v_new.category := coalesce(v_new.category, '');
    v_new.tags := coalesce(v_new.tags, '{}');
    v_new.memo := coalesce(v_new.memo, '');
    v_new.summary := coalesce(v_new.summary, '');
    v_new.body_text := coalesce(v_new.body_text, '');
    v_new.has_file := coalesce(v_new.has_file, false);
    v_new.file_name := coalesce(v_new.file_name, '');
    v_new.file_size := coalesce(v_new.file_size, 0);
    v_new.file_type := coalesce(v_new.file_type, '');
    if v_old.id is not null and public.activity_record_json(v_old) = public.activity_record_json(v_new) then
      return jsonb_build_object('id', p_id, 'version', v_old.version);
    end if;
    insert into public.activity_records as r
      (graduate_id, id, kind, title, year, happened_on, category, tags, memo, summary, body_text,
       has_file, file_name, file_size, file_type, file_id, text_file_id)
    values
      (v_uid, p_id, v_new.kind, v_new.title, v_new.year, v_new.happened_on, v_new.category, v_new.tags, v_new.memo,
       v_new.summary, v_new.body_text, v_new.has_file, v_new.file_name, v_new.file_size, v_new.file_type,
       v_new.file_id, v_new.text_file_id)
    on conflict (graduate_id, id) do update
      set kind = excluded.kind, title = excluded.title, year = excluded.year, happened_on = excluded.happened_on,
          category = excluded.category, tags = excluded.tags, memo = excluded.memo, summary = excluded.summary,
          body_text = excluded.body_text, has_file = excluded.has_file, file_name = excluded.file_name,
          file_size = excluded.file_size, file_type = excluded.file_type, file_id = excluded.file_id,
          text_file_id = excluded.text_file_id, version = r.version + 1, updated_at = now()
    returning * into v_new;
  exception
    when check_violation or not_null_violation or data_exception then
      raise exception 'invalid_input' using detail = 'data';
  end;
  return jsonb_build_object('id', p_id, 'version', v_new.version);
end;
$$;

create function public.delete_bubble_record(p_id text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.documents_lock_self();
  v_n int;
begin
  delete from public.activity_records where graduate_id = v_uid and id = p_id;
  get diagnostics v_n = row_count;
  return jsonb_build_object('id', p_id, 'deleted', v_n > 0);
end;
$$;

create function public.save_bubble_settings(p_data jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.documents_lock_self();
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' or octet_length(p_data::text) > 100000 then
    raise exception 'invalid_input' using detail = 'data';
  end if;
  insert into public.bubble_settings (graduate_id, data) values (v_uid, p_data)
  on conflict (graduate_id) do update set data = excluded.data, updated_at = now();
  return jsonb_build_object('saved', true);
end;
$$;

revoke all on function
  public.bubble_storage_has_room(), public.activity_record_json(public.activity_records), public.bubble_self(),
  public.bubble_overview(), public.bubble_records(text), public.save_bubble_record(text, jsonb),
  public.delete_bubble_record(text), public.save_bubble_settings(jsonb)
from public, anon, authenticated;
grant execute on function
  public.bubble_storage_has_room(), public.bubble_overview(), public.bubble_records(text),
  public.save_bubble_record(text, jsonb), public.delete_bubble_record(text), public.save_bubble_settings(jsonb)
to authenticated;

-- ═════════════ AI 하루 한도: 용도 세 가지(record_classify, record_match, essay_draft)를 더한다 (20261218001000의 함수, 나머지는 같음) ═════════════

create or replace function public.begin_ai_use(p_purpose text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.documents_lock_self();
  v_limit int;
  v_used int;
  v_id uuid;
begin
  if p_purpose is null or p_purpose not in ('document_check', 'record_classify', 'record_match', 'essay_draft') then
    raise exception 'invalid_input' using detail = 'purpose';
  end if;
  if not public.feature_enabled('documents_ai') then
    raise exception 'feature_disabled';
  end if;
  v_limit := case p_purpose
    when 'record_classify' then public.staff_setting_int('bubble.ai_classify_daily_limit', 30)
    when 'record_match' then public.staff_setting_int('bubble.ai_match_daily_limit', 10)
    when 'essay_draft' then public.staff_setting_int('bubble.ai_draft_daily_limit', 5)
    else public.staff_setting_int('documents.ai_check_daily_limit', 5)
  end;
  select count(*)::int into v_used from public.ai_calls a
   where a.user_id = v_uid and a.purpose = p_purpose and a.created_at >= public.documents_kst_day_start(now());
  if v_used >= v_limit then
    raise exception 'daily_limit' using detail = v_limit::text;
  end if;
  insert into public.ai_calls (user_id, purpose) values (v_uid, p_purpose) returning id into v_id;
  return jsonb_build_object('call_id', v_id, 'used', v_used + 1, 'limit', v_limit, 'remaining', v_limit - v_used - 1);
end;
$$;

create or replace function public.finish_ai_use(p_call_id uuid, p_tokens_in int, p_tokens_out int, p_sent boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_n int;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if p_tokens_in is null or p_tokens_out is null or p_tokens_in < 0 or p_tokens_out < 0 then
    raise exception 'invalid_input';
  end if;
  if coalesce(p_sent, true) then
    update public.ai_calls
       set tokens_in = p_tokens_in, tokens_out = p_tokens_out
     where id = p_call_id and user_id = v_uid and purpose in ('document_check', 'record_classify', 'record_match', 'essay_draft', 'mock_interview_feedback')
       and created_at >= now() - interval '1 day';
    get diagnostics v_n = row_count;
    return jsonb_build_object('id', p_call_id, 'kept', v_n > 0);
  end if;
  delete from public.ai_calls
   where id = p_call_id and user_id = v_uid and purpose in ('document_check', 'record_classify', 'record_match', 'essay_draft', 'mock_interview_feedback')
     and created_at >= now() - interval '1 day';
  -- 모의면접 피드백을 보내지 못했으면 다시 받을 수 있게 횟수도 돌려준다
  update public.mock_interviews
     set feedback_attempts = greatest(feedback_attempts - 1, 0), feedback_call_id = null
   where feedback_call_id = p_call_id and graduate_id = v_uid and status = 'submitted';
  return jsonb_build_object('id', p_call_id, 'kept', false);
end;
$$;

-- ═════════════ 내 정보 내려받기: records를 더한다 (20261217005000의 함수, 나머지는 같음) ═════════════

create or replace function public.export_my_data()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_profile jsonb;
  v_out jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select jsonb_build_object(
           'name', u.name, 'email', u.email, 'student_no', g.student_no, 'dept', g.dept, 'degree', g.degree,
           'grad_date', g.grad_date, 'residence_status', g.residence_status, 'phone', g.phone, 'status', g.status,
           'approval_status', g.approval_status, 'consent_at', g.consent_at, 'consent_optional', g.consent_optional,
           'contact_prefs', g.contact_prefs, 'created_at', g.created_at)
    into v_profile
  from public.graduates g join public.users u on u.id = g.user_id
  where g.user_id = v_uid and g.student_no not like 'purged:%';
  if v_profile is null then
    raise exception 'not_registered';
  end if;

  v_out := jsonb_build_object(
    'generated_at', now(),
    'profile', v_profile,
    'checkins', coalesce((
      select jsonb_agg(jsonb_build_object(
               'created_at', c.created_at, 'status', c.status, 'desired_jobs', to_jsonb(c.desired_jobs),
               'desired_region', c.desired_region, 'desired_employment_type', c.desired_employment_type,
               'stage', c.stage, 'needs', to_jsonb(c.needs), 'mood', c.mood, 'memo', c.memo)
             order by c.created_at)
      from public.checkins c where c.graduate_id = v_uid), '[]'::jsonb),
    'applications', coalesce((
      select jsonb_agg(jsonb_build_object(
               'application_id', a.id, 'program_title', p.title, 'program_type', p.type,
               'selection_type', p.selection_type, 'org_name', p.org_name, 'status', a.status,
               'applied_at', a.applied_at, 'decided_at', a.decided_at, 'confirmed_at', a.confirmed_at,
               'waitlist_no', a.waitlist_no, 'late_cancel', a.late_cancel, 'score', a.score,
               'score_detail', a.score_detail,
               'events', coalesce((
                 select jsonb_agg(jsonb_build_object('from_status', e.from_status, 'to_status', e.to_status,
                                                     'created_at', e.created_at) order by e.created_at)
                 from public.application_events e where e.application_id = a.id and not e.draft), '[]'::jsonb))
             order by a.applied_at)
      from public.applications a join public.programs p on p.id = a.program_id
      where a.graduate_id = v_uid), '[]'::jsonb),
    'records', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id, 'data', public.activity_record_json(r))
             order by r.year nulls last, r.created_at)
      from public.activity_records r where r.graduate_id = v_uid), '[]'::jsonb)
  );

  insert into public.audit_logs (actor_id, action, target_id, detail)
  values (v_uid, 'self_export', v_uid::text,
          jsonb_build_object('checkins', jsonb_array_length(v_out -> 'checkins'),
                             'applications', jsonb_array_length(v_out -> 'applications'),
                             'records', jsonb_array_length(v_out -> 'records')));
  return v_out;
end;
$$;

-- ═════════════ 탈퇴·파기: activity_records를 지운다 (20261219004000의 함수, 나머지는 같음) ═════════════

create or replace function public.anonymize_graduate_extensions(p_ids uuid[], p_student_nos text[])
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r record;
  v_next uuid;
begin
  -- 서류·모의면접 (X6). 올린 파일은 서버 액션이 proofs 버킷의 본인 폴더째 지운다.
  -- 첨삭 신청은 건수 통계를 위해 줄만 남기고, 기다리던 신청은 취소한다.
  update public.review_requests q
     set snapshot = '{}'::jsonb, note = null, reply = null, updated_at = now(),
         status = case when q.status in ('pending', 'assigned') then 'cancelled' else q.status end,
         cancelled_at = case when q.status in ('pending', 'assigned') then now() else q.cancelled_at end
   where q.graduate_id = any (p_ids);
  delete from public.application_resumes a where a.graduate_id = any (p_ids);
  delete from public.resumes x where x.graduate_id = any (p_ids);
  delete from public.essays x where x.graduate_id = any (p_ids);
  delete from public.mock_interviews x where x.graduate_id = any (p_ids);
  delete from public.activity_records x where x.graduate_id = any (p_ids);
  delete from public.bubble_settings x where x.graduate_id = any (p_ids);

  -- 스터디·목표·응원 (X7). 개설자였으면 먼저 들어온 멤버가 이어받고, 아무도 없으면 해산한다 (leave_study_group과 같은 규칙)
  for r in
    select sg.id, sg.owner_id, sg.status
      from public.study_groups sg
     where sg.owner_id = any (p_ids)
        or exists (select 1 from public.study_members m where m.group_id = sg.id and m.graduate_id = any (p_ids))
     order by sg.id
     for update
  loop
    delete from public.study_attendance a where a.group_id = r.id and a.graduate_id = any (p_ids);
    delete from public.study_members m where m.group_id = r.id and m.graduate_id = any (p_ids);
    if r.owner_id = any (p_ids) then
      select m.graduate_id into v_next
        from public.study_members m
       where m.group_id = r.id and m.status = 'active'
       order by m.joined_at, m.graduate_id
       limit 1;
      -- 메신저 주소는 개설자의 개인 방일 수 있어 늘 비운다. 이름·소개는 이어받을 사람이 없을 때만 비운다
      update public.study_groups
         set owner_id = v_next, updated_at = now(),
             name = case when v_next is null then '(파기됨)' else name end,
             description = case when v_next is null then null else description end,
             messenger_url = null
       where id = r.id;
      if v_next is not null then
        update public.study_members set role = 'owner', updated_at = now() where group_id = r.id and graduate_id = v_next;
      end if;
    end if;
    if r.status <> 'disbanded' and public.study_active_count(r.id) = 0 then
      update public.study_groups set status = 'disbanded', disbanded_at = now(), updated_at = now() where id = r.id;
      update public.study_members set status = 'declined', updated_at = now() where group_id = r.id and status = 'pending';
    end if;
  end loop;
  delete from public.weekly_goals w where w.graduate_id = any (p_ids);
  delete from public.cheer_messages c where c.graduate_id = any (p_ids);

  -- 멘토링 (X12). 열린 신청은 취소하고 상대에게 알린다. 줄은 상대의 이력이라 남기되 본인이 쓴 글을 지운다.
  for r in
    select q.id, q.topic, q.mentor_id, q.mentee_id
      from public.mentor_requests q
     where (q.mentor_id = any (p_ids) or q.mentee_id = any (p_ids)) and q.status in ('pending', 'accepted')
     order by q.id
     for update
  loop
    update public.mentor_requests set status = 'cancelled', closed_at = now() where id = r.id;
    update public.mentor_sessions set video_url = null where request_id = r.id;
    v_next := case when r.mentor_id = any (p_ids) then r.mentee_id else r.mentor_id end;
    if not (v_next = any (p_ids)) then
      perform public.enqueue_notification(v_next, 'mentor_request_cancelled', 'mentor_request:' || r.id::text,
        jsonb_build_object('request_id', r.id, 'topic', r.topic));
    end if;
  end loop;
  update public.mentor_requests q
     set questions = array['(파기됨)', '(파기됨)', '(파기됨)']
   where q.mentee_id = any (p_ids);
  update public.mentor_sessions s
     set mentee_comment = case when q.mentee_id = any (p_ids) then null else s.mentee_comment end,
         mentor_comment = case when q.mentor_id = any (p_ids) then null else s.mentor_comment end,
         video_url = null
    from public.mentor_requests q
   where q.id = s.request_id and (q.mentee_id = any (p_ids) or q.mentor_id = any (p_ids));
  update public.mentor_reports p set detail = null where p.reporter_id = any (p_ids);
  update public.mentors m
     set status = 'suspended', accepting = false, company_name = null, company_public = false, intro = null, review_note = null
   where m.user_id = any (p_ids);

  -- 협력 기업 (X11): 연락처 공개 동의를 거둔다
  update public.partner_consents c set withdrawn_at = now() where c.graduate_id = any (p_ids) and c.withdrawn_at is null;

  -- 설문 한 줄 의견, 위기 신호 발췌문, 사람이 쓴 사유
  update public.program_surveys s set comment = null, public_consent = false where s.graduate_id = any (p_ids);
  update public.crisis_signals c set excerpt = null, matched_keywords = '{}' where c.graduate_id = any (p_ids);
  update public.result_corrections c set reason = '(파기됨)' where c.graduate_id = any (p_ids);
  update public.penalties p set lift_reason = null where p.graduate_id = any (p_ids);
  update public.application_blocks b set lift_reason = null where b.user_id = any (p_ids);

  delete from public.invite_send_requests i where i.student_no = any (p_student_nos);

  -- 로그인 계정과 올린 파일은 DB 밖에 있어 예약 작업 finish_erasures가 끝까지 정리한다
  insert into public.erasure_cleanups (user_id, files_delete_after)
  select x, now() + pg_catalog.make_interval(months => public.retention_file_months())
    from unnest(p_ids) x
  on conflict (user_id) do nothing;
end;
$$;
