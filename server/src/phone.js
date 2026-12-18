'use strict';
// Egyptian mobile numbers to one form (+201XXXXXXXXX), so one person is one phone number.
// Accepts Arabic-Indic digits, spaces and dashes, and the forms 01..., 1..., 201..., +201..., 00201...

const ARABIC = '٠١٢٣٤٥٦٧٨٩';

function normalizeEgyptMobile(input) {
  if (typeof input !== 'string') return null;
  let s = input.replace(/[٠-٩]/g, (c) => String(ARABIC.indexOf(c))).replace(/[\s\-()]/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  const m = s.match(/^(?:\+?20|0)?(1[0125]\d{8})$/);
  return m ? '+20' + m[1] : null;
}

module.exports = { normalizeEgyptMobile };
