import { nextReportRun } from '../_shared/reportTime.mjs';
export const calculateNextRun = (frequency: string, timeLocal: string) => nextReportRun(frequency, timeLocal);
