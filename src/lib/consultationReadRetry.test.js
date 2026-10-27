import { expect, it } from 'vitest';
import { retryConsultationRead, consultationReadRetryDelay } from './consultationReadRetry';

it.each(['57014','55P03','PGRST003'])('bounds recovery for transient database code %s',code=>{
  expect(retryConsultationRead(0,{code})).toBe(true);
  expect(retryConsultationRead(1,{code})).toBe(true);
  expect(retryConsultationRead(2,{code})).toBe(false);
});
it.each(['42501','40001','22023','54000','SECTOR_CONTEXT_CHANGED',undefined])('never retries authorization, changed scope or invalid query %s',code=>{
  expect(retryConsultationRead(0,{code})).toBe(false);
});
it('backs off instead of hammering a busy server',()=>{
  expect([0,1,2,3].map(consultationReadRetryDelay)).toEqual([500,1000,1500,1500]);
});
