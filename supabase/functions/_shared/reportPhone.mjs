export function normalizeReportPhone(value) {
 const raw=String(value || '').trim();
 if (!raw) return '';
 if (!/^[+\d\s().-]+$/.test(raw)) throw new Error('REPORT_PHONE_INVALID');
 const digits=raw.replace(/\D/g,'');
 const phone=raw.startsWith('+')?`+${digits}`:digits.length===10 || digits.length===11?`+55${digits}`:`+${digits}`;
 if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw new Error('REPORT_PHONE_INVALID');
 return phone;
}
