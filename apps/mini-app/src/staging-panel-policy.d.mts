export function isTransient(kind: string): boolean;
export function failureOutcome(kind: string, onAttempt: boolean): { scopeLost: boolean; lockAnswers: boolean; resync: boolean };
export function remainingSeconds(input: { deadlineAt: string; serverNow: number; receivedAt: number; now: number }): number | null;
export const MAX_RESYNC_ATTEMPTS: number;
export function resyncDelay(attempts: number): number | null;
export function clockText(total: number): string;
export function reviewCell(result: string): { mark: string; word: string; className: 'correct' | 'wrong' | 'blank' };
export function resultLevel(percent: unknown): { word: string; className: 'level-bad' | 'level-mid' | 'level-good' | 'level-top' };
export function stepIndex(index: number, delta: number, length: number): number;
