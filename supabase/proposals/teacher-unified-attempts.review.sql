-- Local test fixture only. Do not apply to a hosted database.
-- In the isolated database this follows the reviewed aF compatibility fixture.
DO $scope$
BEGIN
  IF current_setting('ua.review_unified_attempts_install',true) IS DISTINCT FROM 'isolated-fixture'
     OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_catalog.pg_proc
       WHERE oid=to_regprocedure('ua_private.check_attempt_projection()'))
       IS DISTINCT FROM '779394e88991b865630477d0b657f051f66e576aa20f1564fde8a70d994658a8' THEN
    RAISE EXCEPTION 'Unified attempt proposal requires exact isolated baseline';
  END IF;
END
$scope$;
CREATE OR REPLACE FUNCTION ua_private.check_attempt_projection()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'ua_private'
AS $function$
DECLARE aid uuid; a ua_private.attempts%ROWTYPE; assignment ua_private.assignments%ROWTYPE; has_result boolean; q jsonb; ord jsonb; frozen_options jsonb; ordered_options jsonb; mixed_snapshot jsonb; ans jsonb; part jsonb; answer_limit integer; display_count integer;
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
    SELECT COALESCE(sum(CASE WHEN v->'record'->>'type'='matching' THEN jsonb_array_length(v#>'{record,group,items}')
       WHEN v->'record'->>'type'='written' THEN jsonb_array_length(v#>'{record,parts}') ELSE 1 END),0),
      COALESCE(sum(CASE WHEN v->'record'->>'type'='matching' THEN jsonb_array_length(v#>'{record,group,items}') ELSE 1 END),0)
      INTO answer_limit,display_count FROM jsonb_array_elements(mixed_snapshot#>'{content,rows}') v;
    IF answer_limit NOT BETWEEN 1 AND 600 OR display_count IS DISTINCT FROM (mixed_snapshot->>'question_count')::int
      OR jsonb_array_length(a.body->'answers')>answer_limit
      OR jsonb_array_length(a.body->'answers')<>(SELECT count(DISTINCT (v->>'question_id',v->>'item_id'))
          FROM jsonb_array_elements(a.body->'answers') v) THEN
      RAISE EXCEPTION 'duplicate or excess mixed answers' USING ERRCODE='23514';
    END IF;
    FOR ans IN SELECT value FROM jsonb_array_elements(a.body->'answers') LOOP
      IF jsonb_typeof(ans) IS DISTINCT FROM 'object' OR NOT (ans ?& ARRAY['question_id','item_id','revision'])
        OR jsonb_typeof(ans->'revision') IS DISTINCT FROM 'number'
        OR (ans->>'revision') !~ '^[1-9][0-9]*$'
        OR (ans->>'revision')::numeric>a.state_revision THEN
        RAISE EXCEPTION 'invalid mixed answer fields' USING ERRCODE='23514';
      END IF;
      SELECT value->'record' INTO q FROM jsonb_array_elements(mixed_snapshot#>'{content,rows}')
        WHERE value->>'id'=ans->>'question_id';
      IF NOT FOUND THEN RAISE EXCEPTION 'mixed answer not in publication' USING ERRCODE='23514'; END IF;
      IF q->>'type'='written' THEN
        IF NOT (ans ? 'written_values') OR (ans-ARRAY['question_id','item_id','written_values','revision'])<>'{}'::jsonb
          OR jsonb_typeof(ans->'written_values') IS DISTINCT FROM 'array' OR jsonb_typeof(q->'parts') IS DISTINCT FROM 'array' THEN
          RAISE EXCEPTION 'invalid written answer shape' USING ERRCODE='23514';
        END IF;
        SELECT v INTO part FROM jsonb_array_elements(q->'parts') v WHERE v->>'id'=ans->>'item_id';
        IF NOT FOUND OR jsonb_typeof(part->'fields') IS DISTINCT FROM 'array'
          OR jsonb_array_length(part->'fields') NOT BETWEEN 1 AND 6
          OR jsonb_array_length(ans->'written_values')<>jsonb_array_length(part->'fields') THEN
          RAISE EXCEPTION 'written fields do not match authored part' USING ERRCODE='23514';
        END IF;
        IF EXISTS(SELECT 1 FROM jsonb_array_elements(ans->'written_values') WITH ORDINALITY v(value,idx)
          WHERE jsonb_typeof(v.value) IS DISTINCT FROM 'object' OR NOT (v.value ?& ARRAY['field_id','value'])
            OR (v.value-ARRAY['field_id','value'])<>'{}'::jsonb
            OR v.value->>'field_id' IS DISTINCT FROM (part->'fields'->((v.idx-1)::int)->>'id')
            OR COALESCE(jsonb_typeof(v.value->'value'),'') NOT IN ('null','string')
            OR char_length(v.value->>'value')>160) THEN
          RAISE EXCEPTION 'invalid written field identity or value' USING ERRCODE='23514';
        END IF;
        CONTINUE;
      END IF;
      IF NOT (ans ? 'choice_id') OR (ans-ARRAY['question_id','item_id','choice_id','revision'])<>'{}'::jsonb
        OR NOT COALESCE(CASE WHEN q->>'type'='matching' THEN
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
