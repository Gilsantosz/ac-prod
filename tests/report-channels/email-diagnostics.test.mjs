import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyEmailTransport, smtpTransportOptions} from '../../supabase/functions/send-scheduled-reports/emailSender.ts';
const env = values => ({get: name => values[name]});
test('email diagnostics authenticate and close without publishing a message or revealing credentials',async()=>{
 let verified=0,closed=0;
 const result=await verifyEmailTransport({env:env({SMTP_USER:'fixture@example.invalid',SMTP_PASS:'private-fixture'}),createTransport:options=>{
  assert.equal(options.secure,true);assert.equal(options.port,465);
  return {verify:async()=>{verified++;},close:()=>{closed++;},sendMail:()=>{throw new Error('must not send');}};
 }});
 assert.equal(result.ready,true);assert.equal(result.messageSent,false);assert.equal(verified,1);assert.equal(closed,1);
 assert.ok(!JSON.stringify(result).includes('private-fixture'));
 assert.ok(smtpTransportOptions('user','pass').socketTimeout<30000);
});
test('missing email configuration and authentication rejection remain visible without sending',async()=>{
 const absent=await verifyEmailTransport({env:env({})});
 assert.equal(absent.ready,false);assert.equal(absent.smtp.configured,false);
 const result=await verifyEmailTransport({env:env({SMTP_USER:'user',SMTP_PASS:'secret',RESEND_API_KEY:'fallback-secret'}),createTransport:()=>({verify:async()=>{throw Object.assign(new Error('sensitive SMTP response'),{code:'EAUTH'});},close(){}})});
 assert.equal(result.ready,false);assert.equal(result.smtp.error,'EAUTH');assert.equal(result.resend.configured,true);
 assert.ok(!JSON.stringify(result).includes('sensitive'));assert.equal(result.messageSent,false);
});
