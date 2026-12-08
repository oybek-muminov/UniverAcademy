// Internal errors; the HTTP adapter must add a fresh request_id and the API envelope.
// `stage` is an allowlisted diagnostic label only. `context` may carry opaque
// identifiers, never question content, answers, media bytes, secrets or tokens.
export const FAULT_STAGES = Object.freeze([
  "db_connect",
  "draft_read",
  "question_format",
  "image_access",
  "response_validation",
  "publish_prepare",
  "server_config",
]);
export type FaultStage = (typeof FAULT_STAGES)[number];
export type FaultContext = Readonly<Record<string, string | number | undefined>>;

export class ApiFault extends Error {
  readonly code: string;
  readonly status: number;
  readonly stage?: FaultStage;
  readonly context?: FaultContext;

  constructor(code: string, status: number, stage?: string, context?: FaultContext) {
    super(code);
    this.name = "ApiFault";
    this.code = code;
    this.status = status;
    if (typeof stage === "string" && (FAULT_STAGES as readonly string[]).includes(stage)) this.stage = stage as FaultStage;
    if (context && typeof context === "object" && !Array.isArray(context)) this.context = Object.freeze({ ...context });
  }
}

export function fail(code: string, status: number, stage?: string, context?: FaultContext): never {
  throw new ApiFault(code, status, stage, context);
}
