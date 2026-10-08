import { localParts, localDate, addDays, localInstant } from '../../supabase/functions/_shared/reportTime.mjs';

export function resolveOperatorShiftWindow({ operatorId = null, shiftStartTime = '06:00:00', shiftEndTime = '14:00:00', timezone = 'America/Sao_Paulo', referenceTime = new Date() } = {}) {
  const reference = new Date(referenceTime);
  const parts = localParts(reference, timezone);
  const [sh, sm = 0, ss = 0] = String(shiftStartTime).split(':').map(Number);
  const [eh, em = 0, es = 0] = String(shiftEndTime).split(':').map(Number);
  const now = +parts.hour * 3600 + +parts.minute * 60 + +parts.second;
  const first = sh * 3600 + sm * 60 + ss, last = eh * 3600 + em * 60 + es;
  const overnight = first >= last;
  let date = localDate(reference, timezone);
  if (overnight && now < last) date = addDays(date, -1);
  const endDate = overnight ? addDays(date, 1) : date;
  return { operatorId, timezone, shiftStartTime, shiftEndTime, shiftWorkDate: date,
    shiftStartedAt: localInstant(date, shiftStartTime, timezone).toISOString(),
    shiftEndsAt: localInstant(endDate, shiftEndTime, timezone).toISOString(),
    isInsideShift: overnight ? now >= first || now < last : now >= first && now < last };
}
