-- Review only. Preserve the existing trigger bindings, owner, ACL, and all legacy
-- statement bodies. The only new branches require the explicit matching tags.
DO $scope$
BEGIN
  IF current_setting('ua.review_matching_attempts_install',true) IS DISTINCT FROM 'isolated-fixture' THEN
    RAISE EXCEPTION 'Matching attempt proposal is for the isolated fixture only';
  END IF;
END
$scope$;

-- The existing invariant role receives only the publication columns it checks,
-- and only tagged published rows. It cannot read ordinary/open drafts.
GRANT SELECT (id,demo_id,revision,status,published_snapshot) ON ua_private.test_versions TO ua_invariant_owner;
CREATE POLICY mixed_published_invariant_reader ON ua_private.test_versions
  FOR SELECT TO ua_invariant_owner
  USING (status='published' AND published_snapshot->>'format'='mixed-exam-publication-v1');

CREATE OR REPLACE FUNCTION ua_private.check_attempt_projection()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'ua_private'
AS $function$
DECLARE aid uuid; a ua_private.attempts%ROWTYPE; assignment ua_private.assignments%ROWTYPE; has_result boolean; q jsonb; ord jsonb; frozen_options jsonb; ordered_options jsonb; mixed_snapshot jsonb; ans jsonb;
BEGIN
  IF TG_TABLE_NAME='attempts' THEN aid:=NEW.id; ELSE aid:=NEW.attempt_id; END IF;
  SELECT * INTO STRICT a FROM ua_private.attempts WHERE id=aid;
  SELECT * INTO STRICT assignment FROM ua_private.assignments WHERE id=a.assignment_id;
  IF a.body->>'groupId' IS DISTINCT FROM assignment.group_id::text OR a.frozen_test IS DISTINCT FROM assignment.record->'published' THEN
    RAISE EXCEPTION 'attempt outside frozen assignment binding' USING ERRCODE='23514'; END IF;
  -- The legacy answers trigger still requires frozen questions and refuses writes for this pointer.
  IF a.frozen_test->>'format' = 'mixed-publication-pointer-v1' THEN
    IF assignment.record->>'format' IS DISTINCT FROM 'mixed-assignment-v1'
      OR a.body->>'format' IS DISTINCT FROM 'mixed-attempt-v1'
      OR a.body->>'status' NOT IN ('in_progress','submitted','expired')
      OR jsonb_typeof(a.body->'answers') IS DISTINCT FROM 'array'
      OR jsonb_array_length(a.question_order)<>0
      OR a.generation<>1
      OR (a.state_revision=1 AND jsonb_array_length(a.body->'answers')<>0) THEN
      RAISE EXCEPTION 'invalid mixed attempt shape' USING ERRCODE='23514';
    END IF;
    SELECT v.published_snapshot INTO mixed_snapshot FROM ua_private.test_versions v
      WHERE v.id=assignment.version_id AND v.demo_id=a.demo_id AND v.status='published'
        AND v.revision::text=a.frozen_test->>'revision';
    IF mixed_snapshot->>'format' IS DISTINCT FROM 'mixed-exam-publication-v1'
      OR mixed_snapshot->>'version_id' IS DISTINCT FROM assignment.version_id::text
      OR mixed_snapshot->>'demo_id' IS DISTINCT FROM a.demo_id::text
      OR mixed_snapshot->>'revision' IS DISTINCT FROM a.frozen_test->>'revision'
      OR jsonb_typeof(mixed_snapshot#>'{content,rows}') IS DISTINCT FROM 'array'
      OR jsonb_typeof(mixed_snapshot->'question_count') IS DISTINCT FROM 'number'
      OR a.body->>'deadlineAt' IS DISTINCT FROM least(
        (a.body->>'startedAt')::bigint+(mixed_snapshot->>'duration_seconds')::bigint*1000,
        (assignment.record#>>'{admission,closesAt}')::bigint)::text
      OR (a.body->>'startedAt')::bigint<(assignment.record#>>'{admission,opensAt}')::bigint
      OR (a.body->>'status'='expired' AND a.body->>'completedAt' IS DISTINCT FROM a.body->>'deadlineAt')
      OR (a.body->>'status'='submitted' AND COALESCE((a.body->>'completedAt')::bigint>=(a.body->>'deadlineAt')::bigint,true)) THEN
      RAISE EXCEPTION 'mixed attempt outside publication binding' USING ERRCODE='23514';
    END IF;
    IF jsonb_array_length(a.body->'answers')>(mixed_snapshot->>'question_count')::int
      OR jsonb_array_length(a.body->'answers')<>(SELECT count(DISTINCT (v->>'question_id',v->>'item_id'))
          FROM jsonb_array_elements(a.body->'answers') v) THEN
      RAISE EXCEPTION 'duplicate or excess mixed answers' USING ERRCODE='23514';
    END IF;
    FOR ans IN SELECT value FROM jsonb_array_elements(a.body->'answers') LOOP
      IF jsonb_typeof(ans) IS DISTINCT FROM 'object' OR NOT (ans ?& ARRAY['question_id','item_id','choice_id','revision'])
        OR (ans-ARRAY['question_id','item_id','choice_id','revision'])<>'{}'::jsonb
        OR jsonb_typeof(ans->'revision') IS DISTINCT FROM 'number'
        OR (ans->>'revision') !~ '^[1-9][0-9]*$'
        OR (ans->>'revision')::numeric>a.state_revision THEN
        RAISE EXCEPTION 'invalid mixed answer fields' USING ERRCODE='23514';
      END IF;
      SELECT value->'record' INTO q FROM jsonb_array_elements(mixed_snapshot#>'{content,rows}')
        WHERE value->>'id'=ans->>'question_id';
      IF NOT FOUND OR NOT COALESCE(CASE WHEN q->>'type'='matching' THEN
        EXISTS(SELECT 1 FROM jsonb_array_elements(q#>'{group,items}') elem WHERE elem->>'id'=ans->>'item_id')
        AND (ans->'choice_id'='null'::jsonb OR EXISTS(SELECT 1 FROM jsonb_array_elements(q#>'{group,choices}') elem WHERE elem->>'id'=ans->>'choice_id'))
      ELSE
        ans->'item_id'='null'::jsonb
        AND (ans->'choice_id'='null'::jsonb OR EXISTS(SELECT 1 FROM jsonb_array_elements(q->'options') elem WHERE elem->>'id'=ans->>'choice_id'))
      END,false) THEN
        RAISE EXCEPTION 'mixed answer not in publication' USING ERRCODE='23514';
      END IF;
    END LOOP;
    SELECT EXISTS(SELECT 1 FROM ua_private.ordinary_results WHERE attempt_id=aid) INTO has_result;
    IF has_result IS DISTINCT FROM (a.body->>'status' IN ('submitted','expired')) THEN
      RAISE EXCEPTION 'mixed attempt/result invariant' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
  END IF;
  IF jsonb_typeof(a.frozen_test->'questions') IS DISTINCT FROM 'array'
    OR jsonb_typeof(a.frozen_test->'durationMs') IS DISTINCT FROM 'number'
    OR jsonb_typeof(a.frozen_test->'individualEnabled') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'invalid frozen test shape' USING ERRCODE='23514'; END IF;
  IF (a.frozen_test->>'durationMs')::ua_private.safe_counter=0 OR jsonb_array_length(a.frozen_test->'questions')=0
     OR jsonb_array_length(a.question_order)<>jsonb_array_length(a.frozen_test->'questions')
     OR (SELECT count(DISTINCT value->>'id') FROM jsonb_array_elements(a.frozen_test->'questions'))<>jsonb_array_length(a.frozen_test->'questions')
     OR (SELECT count(DISTINCT value->>'questionId') FROM jsonb_array_elements(a.question_order))<>jsonb_array_length(a.question_order) THEN
    RAISE EXCEPTION 'frozen question/order set mismatch' USING ERRCODE='23514'; END IF;
  FOR q IN SELECT value FROM jsonb_array_elements(a.frozen_test->'questions') LOOP
    SELECT value INTO STRICT ord FROM jsonb_array_elements(a.question_order) WHERE value->>'questionId'=q->>'id';
    IF jsonb_typeof(q->'optionIds') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'missing frozen options' USING ERRCODE='23514'; END IF;
    IF jsonb_array_length(q->'optionIds')<>4
      OR (SELECT count(DISTINCT value) FROM jsonb_array_elements(q->'optionIds'))<>4
      OR NOT COALESCE(q->'optionIds' ? (q->>'correctOptionId'),false) THEN
      RAISE EXCEPTION 'invalid frozen option set' USING ERRCODE='23514'; END IF;
    SELECT jsonb_agg(value ORDER BY value) INTO frozen_options FROM jsonb_array_elements(q->'optionIds');
    SELECT jsonb_agg(value ORDER BY value) INTO ordered_options FROM jsonb_array_elements(ord->'optionIds');
    IF ordered_options IS DISTINCT FROM frozen_options THEN RAISE EXCEPTION 'ordered options outside frozen set' USING ERRCODE='23514'; END IF;
  END LOOP;
  SELECT EXISTS(SELECT 1 FROM ua_private.ordinary_results WHERE attempt_id=aid) INTO has_result;
  IF (a.body->>'status'='in_progress' AND has_result)
     OR (a.body->>'status' IN ('submitted','expired') AND NOT has_result) THEN
    RAISE EXCEPTION 'attempt/ordinary invariant' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION ua_private.guard_history()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'ua_private'
AS $function$
DECLARE b jsonb := to_jsonb(OLD); n jsonb := to_jsonb(NEW);
BEGIN
  IF TG_TABLE_NAME IN ('ordinary_results','command_receipts','staff_receipts','staff_audit',
      'clerk_exchange_replays','init_data_replays','clerk_family_bindings','statistical_bonuses','attempt_cancellations','assignments') THEN
    IF n IS DISTINCT FROM b THEN RAISE EXCEPTION 'immutable history: %',TG_TABLE_NAME USING ERRCODE='23514'; END IF;
  ELSIF TG_TABLE_NAME='student_access' THEN
    IF (n-'superseded') IS DISTINCT FROM (b-'superseded') OR (OLD.superseded AND NOT NEW.superseded) THEN RAISE EXCEPTION 'immutable access binding' USING ERRCODE='23514'; END IF;
  ELSIF TG_TABLE_NAME='student_refresh' THEN
    IF (n-'consumed') IS DISTINCT FROM (b-'consumed') OR (OLD.consumed AND NOT NEW.consumed) THEN RAISE EXCEPTION 'immutable refresh binding' USING ERRCODE='23514'; END IF;
  ELSIF TG_TABLE_NAME='student_families' THEN
    IF (n-ARRAY['revoked_at_ms','logout_retain_until_ms']) IS DISTINCT FROM (b-ARRAY['revoked_at_ms','logout_retain_until_ms'])
       OR (OLD.revoked_at_ms IS NOT NULL AND n IS DISTINCT FROM b)
       OR (OLD.revoked_at_ms IS NULL AND NEW.revoked_at_ms IS NULL AND NEW.logout_retain_until_ms IS DISTINCT FROM OLD.logout_retain_until_ms) THEN
      RAISE EXCEPTION 'immutable family origin/expiry/first revocation' USING ERRCODE='23514'; END IF;
  ELSIF TG_TABLE_NAME='clerk_student_sessions' THEN
    IF (n-'retired_at_ms') IS DISTINCT FROM (b-'retired_at_ms') OR (OLD.retired_at_ms IS NOT NULL AND NEW.retired_at_ms IS DISTINCT FROM OLD.retired_at_ms) THEN
      RAISE EXCEPTION 'immutable provider session/first retirement' USING ERRCODE='23514'; END IF;
  ELSIF TG_TABLE_NAME='test_versions' THEN
    IF NEW.id<>OLD.id OR NEW.demo_id<>OLD.demo_id OR NEW.revision<>OLD.revision+1 OR OLD.status<>'draft' OR (OLD.published_snapshot IS NOT NULL AND OLD.published_snapshot<>'null'::jsonb) THEN
      RAISE EXCEPTION 'frozen version/revision' USING ERRCODE='23514'; END IF;
  ELSIF TG_TABLE_NAME='attempts' THEN
    IF OLD.frozen_test->>'format'='mixed-publication-pointer-v1' THEN
      IF (n-ARRAY['body','state_revision']) IS DISTINCT FROM (b-ARRAY['body','state_revision'])
        OR (NEW.body-ARRAY['status','completedAt','stateRevision','seriesStateRevision','answers'])
          IS DISTINCT FROM (OLD.body-ARRAY['status','completedAt','stateRevision','seriesStateRevision','answers'])
        OR NEW.state_revision<>OLD.state_revision+1
        OR (NEW.body->>'seriesStateRevision')::bigint<>(OLD.body->>'seriesStateRevision')::bigint+1
        OR OLD.body->>'status'<>'in_progress' THEN
        RAISE EXCEPTION 'immutable mixed attempt/history or invalid revision' USING ERRCODE='23514';
      END IF;
      IF NEW.body->>'status' IN ('submitted','expired') THEN
        IF NEW.body->'answers' IS DISTINCT FROM OLD.body->'answers' THEN
          RAISE EXCEPTION 'cannot edit mixed answers when finalizing' USING ERRCODE='23514';
        END IF;
      ELSIF NEW.body->>'status'='in_progress' THEN
        IF EXISTS(SELECT 1 FROM jsonb_array_elements(OLD.body->'answers') x
          WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.body->'answers') y
            WHERE y->>'question_id'=x->>'question_id' AND y->>'item_id' IS NOT DISTINCT FROM x->>'item_id'))
          OR (SELECT count(*) FROM jsonb_array_elements(NEW.body->'answers') y
            WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(OLD.body->'answers') x WHERE x=y))<>1
          OR EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.body->'answers') y
            LEFT JOIN LATERAL (SELECT x AS previous FROM jsonb_array_elements(OLD.body->'answers') x
              WHERE y->>'question_id'=x->>'question_id' AND y->>'item_id' IS NOT DISTINCT FROM x->>'item_id') prior_answer ON true
              WHERE y IS DISTINCT FROM prior_answer.previous AND (y->>'revision')::bigint IS DISTINCT FROM COALESCE((prior_answer.previous->>'revision')::bigint,0)+1) THEN
          RAISE EXCEPTION 'invalid mixed answer history or CAS' USING ERRCODE='23514';
        END IF;
      ELSE
        RAISE EXCEPTION 'unsupported mixed terminal status' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END IF;

    IF (n-ARRAY['body','state_revision']) IS DISTINCT FROM (b-ARRAY['body','state_revision'])
      OR (NEW.body-ARRAY['status','completedAt','stateRevision','seriesStateRevision']) IS DISTINCT FROM (OLD.body-ARRAY['status','completedAt','stateRevision','seriesStateRevision'])
      OR NEW.state_revision<>OLD.state_revision+1
      OR (NEW.body->>'seriesStateRevision')::bigint<>(OLD.body->>'seriesStateRevision')::bigint+1
      OR OLD.body->>'status'<>'in_progress' THEN
      RAISE EXCEPTION 'immutable attempt/history or invalid revision' USING ERRCODE='23514'; END IF;
  ELSIF TG_TABLE_NAME='exam_series' THEN
    IF NEW.person_id<>OLD.person_id OR NEW.demo_id<>OLD.demo_id OR NEW.id<>OLD.id
      OR (OLD.normal_attempt_used AND NOT NEW.normal_attempt_used) OR NEW.generation<OLD.generation OR NEW.state_revision<OLD.state_revision THEN
      RAISE EXCEPTION 'immutable series identity/global normal usage' USING ERRCODE='23514'; END IF;
  ELSIF TG_TABLE_NAME='answers' THEN
    IF NEW.attempt_id<>OLD.attempt_id OR NEW.question_id<>OLD.question_id OR NEW.revision<>OLD.revision+1 THEN
      RAISE EXCEPTION 'immutable answer identity or invalid CAS revision' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $function$;
