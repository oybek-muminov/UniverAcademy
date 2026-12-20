import type {PilotDashboard} from './staging-student-port.ts';
export function tashkentTime(ms:number):string;
export function openingLabel(opensAt:number):string;
export function nextScheduleDelay(dashboard:PilotDashboard, elapsedMs:number):number|null;

export function analysisUnlockLabel(closesAt?:number):string;
