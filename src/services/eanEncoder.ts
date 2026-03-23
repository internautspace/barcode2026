/**
 * EAN-13 Encoder for barcode fonts like eanbwrp36tt.ttf
 * 
 * Mapping:
 * - First digit: 0-9 (rendered as text only)
 * - L-set (Left side, parity A): 0-9
 * - G-set (Left side, parity B): A-J (A=0, B=1, ..., J=9)
 * - R-set (Right side): a-j (a=0, b=1, ..., j=9)
 * - Start/End guards: !
 * - Middle separator: -
 */

const PARITY_PATTERNS = [
  'LLLLLL', // 0
  'LLGLGG', // 1
  'LLGGLG', // 2
  'LLGGGL', // 3
  'LGLLGG', // 4
  'LGGLLG', // 5
  'LGGGLL', // 6
  'LGLGLG', // 7
  'LGLGGL', // 8
  'LGGLGL', // 9
];

const L_SET = '0123456789';
const G_SET = 'ABCDEFGHIJ';
const R_SET = 'abcdefghij';

export function getFullEAN13(code: string): string {
  let ean = code.trim();
  if (ean.length === 12) {
    let sum = 0;
    for (let i = 0; i < 12; i++) {
      sum += parseInt(ean[i]) * (i % 2 === 0 ? 1 : 3);
    }
    const checksum = (10 - (sum % 10)) % 10;
    ean += checksum;
  }
  return ean;
}

export function encodeEAN13(code: string): string {
  // Ensure we have 13 digits
  const ean = getFullEAN13(code);

  if (ean.length !== 13 || !/^\d+$/.test(ean)) {
    throw new Error('Invalid EAN-13 code');
  }

  const firstDigit = parseInt(ean[0]);
  const parityPattern = PARITY_PATTERNS[firstDigit];
  
  let encoded = ean[0] + '!'; // First digit + Start guard

  // Left side (6 digits)
  for (let i = 0; i < 6; i++) {
    const digit = parseInt(ean[i + 1]);
    const set = parityPattern[i];
    if (set === 'L') {
      encoded += L_SET[digit];
    } else {
      encoded += G_SET[digit];
    }
  }

  encoded += '-'; // Middle separator

  // Right side (6 digits)
  for (let i = 0; i < 6; i++) {
    const digit = parseInt(ean[i + 7]);
    encoded += R_SET[digit];
  }

  encoded += '!'; // End guard

  return encoded;
}
