// Bangladeshi mobile numbers: 11 digits starting with 01, third digit 3-9
// (013-019). Customers type them in many shapes: +880 1712-345678,
// 8801712345678, 01712 345678. Normalise once and store one canonical form.
//
// Do NOT infer the wallet from the operator prefix. bKash, Nagad and Upay
// accounts are not tied to one mobile operator, so let the customer choose.

const CANONICAL = /^01[3-9]\d{8}$/;

export function normalizeBdMobile(input) {
  if (typeof input !== 'string') return null;
  let digits = input.replace(/[\s\-().]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  if (!/^\d+$/.test(digits)) return null;
  if (digits.startsWith('880')) digits = '0' + digits.slice(3);
  return CANONICAL.test(digits) ? digits : null;
}
