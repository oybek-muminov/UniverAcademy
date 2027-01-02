import { fail } from "../fault.ts";
import { validatePublishedTest } from "../ordinary.ts";
import type { AttemptRecord, AnswerAck } from "../attempts.ts";
import type { ExactOrdinary, PublishedTest, Ratio } from "../ordinary.ts";
import { integer, own, query } from "./postgres-transaction.ts";
import type { LockedTransaction } from "./postgres-transaction.ts";

type StoredTest = Omit<PublishedTest, "questions"> & { questions: {
  id: string; optionIds: string[]; correctOptionId: string;
  individualPoints: { numerator: string; denominator: string } | null;
}[] };
const exact = (r: Ratio) => ({ numerator: r.numerator.toString(), denominator: r.denominator.toString() });
export function decodeRatio(value: { numerator: string; denominator: string }): Ratio {
  if (!/^(0|[1-9][0-9]*)$/.test(value.numerator) || !/^[1-9][0-9]*$/.test(value.denominator))
    fail("RESPONSE_INVARIANT_FAILED", 500);
  return { numerator: BigInt(value.numerator), denominator: BigInt(value.denominator) };
}
export function encodePublished(test: PublishedTest): StoredTest {
  return { ...test, questions: test.questions.map((q) => ({ ...q, optionIds: [...q.optionIds],
    individualPoints: q.individualPoints ? exact(q.individualPoints) : null })) };
}
export function decodePublished(stored: StoredTest): PublishedTest {
  if (!stored || typeof stored !== 'object' || Object.hasOwn(stored,'format') || !Array.isArray(stored.questions))
    fail('TEST_FORMAT_UNSUPPORTED',409);
  const test: PublishedTest = { ...stored, questions: stored.questions.map((q) => ({ ...q,
    individualPoints: q.individualPoints ? decodeRatio(q.individualPoints) : null })) };
  validatePublishedTest(test);
  return test;
}
export function encodeOrdinary(o: ExactOrdinary) {
  return { earned: exact(o.earned), maximum: exact(o.maximum), percentage: exact(o.percentage), calculatedAt: o.calculatedAt };
}
function recordNumbers(record: Omit<AttemptRecord, "published" | "questionOrder" | "answers" | "ordinary">): void {
  const values = [record.generation, record.stateRevision, record.seriesStateRevision, record.startedAt, record.deadlineAt];
  if (values.some((n) => !Number.isSafeInteger(n) || n < 0) || record.generation < 1 ||
      record.deadlineAt <= record.startedAt || record.deadlineAt > 8_640_000_000_000_000 ||
      (record.completedAt !== null && (!Number.isSafeInteger(record.completedAt) || record.completedAt < record.startedAt)))
    fail("RESPONSE_INVARIANT_FAILED", 500);
}
export class AttemptRows {
  async insert(tx: LockedTransaction, record: AttemptRecord, newSeriesId?: string,
      receipt?: {key:string;payload:string}): Promise<void> {
    own(tx, record.personId); recordNumbers(record); validatePublishedTest(record.published);
    if (receipt && !newSeriesId) fail("RESPONSE_INVARIANT_FAILED", 500);
    if (record.status !== "in_progress" || record.answers.length || record.ordinary || record.generation !== 1)
      fail("RESPONSE_INVARIANT_FAILED", 500);
    const { published, questionOrder, answers: _, ordinary: __, ...body } = record;
    const insert = "INSERT INTO ua_private.attempts(id,person_id,assignment_id,demo_id,generation,state_revision,body,frozen_test,question_order) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb) ON CONFLICT(id) DO NOTHING RETURNING id";
    const args = [record.id, record.personId, record.assignmentId, published.demoId, record.generation, record.stateRevision,
      JSON.stringify(body), JSON.stringify(encodePublished(published)), JSON.stringify(questionOrder)];
    const series = `INSERT INTO ua_private.exam_series(person_id,demo_id,id,current_attempt_id,generation,state_revision,
          normal_attempt_used,official_attempt_id,recovery_state,recovery_window)
        SELECT $2,$4,$10,id,1,1,true,NULL,'none',NULL FROM started RETURNING current_attempt_id`;
    // Only a newly inserted series can produce a start receipt.
    const r = receipt ? await query(tx, "ua_cabinet_start", `WITH started AS (${insert}), created AS (${series})
        INSERT INTO ua_private.command_receipts(person_id,key,payload,attempt_id)
        SELECT $2,$11,$12,current_attempt_id FROM created RETURNING attempt_id`,
        [...args,newSeriesId,receipt.key,receipt.payload])
      : newSeriesId === undefined ? await query(tx, "ua_attempt_insert", insert, args)
      : await query(tx, "ua_attempt_start_series", `WITH started AS (${insert}) ${series}`, [...args,newSeriesId]);
    if (r.rowCount !== 1) fail("RESPONSE_INVARIANT_FAILED", 500);
  }
  async load(tx: LockedTransaction, personId: string, attemptId: string, seriesLocked = false): Promise<AttemptRecord> {
    own(tx, personId);
    // Cabinet already holds the person and series locks. Use one snapshot and
    // one round trip for the immutable test, mutable answers and optional grade.
    const data = seriesLocked ? await query(tx, "ua_attempt_with_answers", `SELECT body, frozen_test, question_order,
      (SELECT json_agg(a ORDER BY a.question_id) FROM
        (SELECT question_id,selected_option_id,revision::text,saved_at_ms::text,series_state_revision::text
         FROM ua_private.answers WHERE attempt_id=$1) a) AS answer_rows,
      (SELECT exact_result FROM ua_private.ordinary_results WHERE attempt_id=$1) AS exact_result
      FROM ua_private.attempts WHERE id=$1 AND person_id=$2 FOR UPDATE`, [attemptId, personId])
      : await query(tx, "ua_attempt_load", "SELECT body, frozen_test, question_order FROM ua_private.attempts WHERE id=$1 AND person_id=$2 FOR UPDATE", [attemptId, personId]);
    if (data.rows.length !== 1) fail("NOT_FOUND", 404);
    const row = data.rows[0], body = row.body as Omit<AttemptRecord, "published" | "questionOrder" | "answers" | "ordinary">;
    if (body.id !== attemptId || body.personId !== personId) fail("RESPONSE_INVARIANT_FAILED", 500);
    recordNumbers(body);
    const stored = row.frozen_test as StoredTest;
    const published = decodePublished(stored);
    const answers = seriesLocked ? { rows: (row.answer_rows ?? []) as Record<string, unknown>[] }
      : await query(tx, "ua_answers_load", "SELECT question_id, selected_option_id, revision::text, saved_at_ms::text, series_state_revision::text FROM ua_private.answers WHERE attempt_id=$1 ORDER BY question_id", [attemptId]);
    const mapped: AnswerAck[] = answers.rows.map((a) => ({ questionId: a.question_id as string,
      selectedOptionId: a.selected_option_id as string | null, revision: integer(a.revision), savedAt: integer(a.saved_at_ms),
      seriesStateRevision: integer(a.series_state_revision) }));
    const result = seriesLocked ? { rows: [row] }
      : await query(tx, "ua_ordinary_load", "SELECT exact_result FROM ua_private.ordinary_results WHERE attempt_id=$1", [attemptId]);
    const raw = result.rows[0]?.exact_result as ReturnType<typeof encodeOrdinary> | undefined;
    const ordinary = raw ? { earned: decodeRatio(raw.earned), maximum: decodeRatio(raw.maximum),
      percentage: decodeRatio(raw.percentage), calculatedAt: raw.calculatedAt } : null;
    return { ...body, published, questionOrder: row.question_order as AttemptRecord["questionOrder"], answers: mapped, ordinary };
  }
  async persist(tx: LockedTransaction, before: AttemptRecord, next: AttemptRecord, seriesLocked = false,
      receipt?: {key:string;payload:string}): Promise<void> {
    own(tx, before.personId);
    recordNumbers(before); recordNumbers(next);
    if (next.answers.some((a) => [a.revision,a.savedAt,a.seriesStateRevision].some((n) => !Number.isSafeInteger(n) || n < 0) || a.revision < 1))
      fail("RESPONSE_INVARIANT_FAILED", 500);
    // Transitions normally share the frozen test and order. Only compare full
    // serialized values when a caller supplies a different object.
    if (before.id !== next.id || before.personId !== next.personId || before.assignmentId !== next.assignmentId ||
        before.groupId !== next.groupId || before.generation !== next.generation || before.startedAt !== next.startedAt ||
        before.deadlineAt !== next.deadlineAt ||
        (before.published !== next.published &&
          JSON.stringify(encodePublished(before.published)) !== JSON.stringify(encodePublished(next.published))) ||
        (before.questionOrder !== next.questionOrder && JSON.stringify(before.questionOrder) !== JSON.stringify(next.questionOrder)))
      fail("RESPONSE_INVARIANT_FAILED", 500);
    if (before.ordinary && JSON.stringify(encodeOrdinary(before.ordinary)) !==
        (next.ordinary ? JSON.stringify(encodeOrdinary(next.ordinary)) : null)) fail("RESPONSE_INVARIANT_FAILED", 500);
    if (next.stateRevision === before.stateRevision) return; // Idempotent terminal projection.
    if (next.stateRevision !== before.stateRevision + 1 || next.seriesStateRevision !== before.seriesStateRevision + 1)
      fail("RESPONSE_INVARIANT_FAILED", 500);
    const { answers: _, ordinary: __, published: ___, questionOrder: ____, ...body } = next;
    const write = "UPDATE ua_private.attempts SET body=$1::jsonb, state_revision=$2 WHERE id=$3 AND person_id=$4 AND generation=$5 AND state_revision=$6 RETURNING id";
    const args = [JSON.stringify(body), next.stateRevision, next.id, next.personId, next.generation, before.stateRevision];
    const changes: AnswerAck[] = [];
    if (before.answers !== next.answers) {
      const prior = new Map(before.answers.map(a => [a.questionId, a]));
      for (const answer of next.answers) {
        const old = prior.get(answer.questionId);
        prior.delete(answer.questionId);
        if (old === answer || (old && JSON.stringify(old) === JSON.stringify(answer))) continue;
        if (answer.revision !== (old?.revision ?? 0) + 1) fail("RESPONSE_INVARIANT_FAILED", 500);
        changes.push(answer);
      }
      if (prior.size) fail("RESPONSE_INVARIANT_FAILED", 500);
    }
    if (receipt && (!seriesLocked || changes.length !== 1 || next.ordinary ||
        changes[0].seriesStateRevision !== next.seriesStateRevision)) fail("RESPONSE_INVARIANT_FAILED", 500);
    if (seriesLocked) {
      // The cabinet has already locked both rows. For a single save, let only
      // a successful answer CAS produce the receipt. Failures roll back all writes.
      const advance = `WITH changed AS (${write}), advanced AS (
        UPDATE ua_private.exam_series SET state_revision=$7,
          official_attempt_id=CASE WHEN $8 THEN $3 ELSE official_attempt_id END
        WHERE person_id=$4 AND demo_id=$9 AND current_attempt_id=(SELECT id FROM changed)
          AND generation=$5 RETURNING current_attempt_id)`;
      const ids = "SELECT (SELECT id FROM changed) AS attempt, (SELECT current_attempt_id FROM advanced) AS series";
      const values = [...args,next.seriesStateRevision,!!next.ordinary,next.published.demoId];
      const a = changes[0];
      const updated = receipt ? await query(tx, "ua_cabinet_save_answer", `${advance}, saved AS (
        INSERT INTO ua_private.answers(attempt_id,question_id,selected_option_id,revision,saved_at_ms,series_state_revision)
        SELECT current_attempt_id,$10,$11,$12,$13,$7 FROM advanced
        ON CONFLICT(attempt_id,question_id) DO UPDATE SET selected_option_id=EXCLUDED.selected_option_id,
          revision=EXCLUDED.revision,saved_at_ms=EXCLUDED.saved_at_ms,series_state_revision=EXCLUDED.series_state_revision
        WHERE ua_private.answers.revision=EXCLUDED.revision-1 RETURNING attempt_id
      ), recorded AS (
        INSERT INTO ua_private.command_receipts(person_id,key,payload,attempt_id)
        SELECT $4,$14,$15,attempt_id FROM saved RETURNING attempt_id)
      ${ids}, (SELECT attempt_id FROM recorded) AS recorded`,
        [...values,a.questionId,a.selectedOptionId,a.revision,a.savedAt,receipt.key,receipt.payload])
        : await query(tx, "ua_attempt_and_series", `${advance} ${ids}`, values);
      if (updated.rows[0]?.attempt !== next.id) fail("STATE_REVISION_CONFLICT", 409);
      if (updated.rows[0]?.series !== next.id) fail("ATTEMPT_SUPERSEDED", 409);
      if (receipt) {
        if (updated.rows[0]?.recorded !== next.id) fail("REVISION_CONFLICT", 409);
        return;
      }
    } else {
      const update = await query(tx, "ua_attempt_update", write, args);
      if (update.rowCount !== 1) fail("STATE_REVISION_CONFLICT", 409);
    }
    for (const answer of changes) {
      const saved = await query(tx, "ua_answer_cas", `INSERT INTO ua_private.answers(attempt_id,question_id,selected_option_id,revision,saved_at_ms,series_state_revision)
VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(attempt_id,question_id) DO UPDATE SET selected_option_id=EXCLUDED.selected_option_id,revision=EXCLUDED.revision,saved_at_ms=EXCLUDED.saved_at_ms,series_state_revision=EXCLUDED.series_state_revision
WHERE ua_private.answers.revision=$7 RETURNING question_id`, [next.id, answer.questionId, answer.selectedOptionId,
        answer.revision, answer.savedAt, answer.seriesStateRevision, answer.revision - 1]);
      if (saved.rowCount !== 1) fail("REVISION_CONFLICT", 409);
    }
    if (next.ordinary) {
      const saved = await query(tx, "ua_ordinary_insert", "INSERT INTO ua_private.ordinary_results(attempt_id,exact_result) VALUES($1,$2::jsonb) ON CONFLICT(attempt_id) DO NOTHING RETURNING attempt_id", [next.id, JSON.stringify(encodeOrdinary(next.ordinary))]);
      if (saved.rowCount !== 1) fail("RESPONSE_INVARIANT_FAILED", 500);
    }
    if (seriesLocked) return;
    const series = await query(tx, "ua_series_update", "UPDATE ua_private.exam_series SET state_revision=$1,official_attempt_id=CASE WHEN $2 THEN $3 ELSE official_attempt_id END WHERE person_id=$4 AND demo_id=$5 AND current_attempt_id=$3 AND generation=$6 RETURNING current_attempt_id", [next.seriesStateRevision, !!next.ordinary, next.id, next.personId, next.published.demoId, next.generation]);
    if (series.rowCount !== 1) fail("ATTEMPT_SUPERSEDED", 409);
  }
}
