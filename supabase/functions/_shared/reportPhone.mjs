// Accepts the ways people usually type a Brazilian mobile: "(11) 99999-9999",
// "11 99999 9999", "011 99999-9999" (carrier/long-distance zero), "0055..." or
// "+55 ...". Numbers without "+" and with 10/11 digits are Brazilian (DDD +
// number). Any "+55" result must have a valid DDD and 8 or 9 local digits.
export function normalizeReportPhone(value) {
 const raw=String(value || '').trim();
 if (!raw) return '';
 if (!/^[+\d\s().-]+$/.test(raw)) throw new Error('REPORT_PHONE_INVALID');
 const international=raw.startsWith('+');
 const digits=international?raw.replace(/\D/g,''):raw.replace(/\D/g,'').replace(/^0+/,'');
 const phone=international?`+${digits}`:digits.length===10 || digits.length===11?`+55${digits}`:`+${digits}`;
 if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw new Error('REPORT_PHONE_INVALID');
 if (phone.startsWith('+55') && !/^\+55[1-9][1-9]\d{8,9}$/.test(phone)) throw new Error('REPORT_PHONE_INVALID');
 return phone;
}
