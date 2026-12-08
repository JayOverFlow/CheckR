import type { CheckRDatabase } from '../db/database.ts';

export const SCAN_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const SCAN_CODE_REGEX = /^CHK:[2-9A-HJ-KM-NP-Z]{4}$/;

const SCAN_CODE_LENGTH = 4;
const MAX_SCAN_CODE_ATTEMPTS = 10_000;

export function generateUniqueScanCode(existingCodes: Set<string>): string {
  const alphabetLength = SCAN_CODE_ALPHABET.length;
  const maxSpace = alphabetLength ** SCAN_CODE_LENGTH;
  if (existingCodes.size >= maxSpace) {
    throw new Error('No unique Scan Codes remain.');
  }

  const randomValues = new Uint32Array(SCAN_CODE_LENGTH);
  for (let attempt = 0; attempt < MAX_SCAN_CODE_ATTEMPTS; attempt++) {
    crypto.getRandomValues(randomValues);
    let suffix = '';
    for (let i = 0; i < SCAN_CODE_LENGTH; i++) {
      suffix += SCAN_CODE_ALPHABET[randomValues[i] % alphabetLength];
    }
    const code = `CHK:${suffix}`;
    if (!existingCodes.has(code)) {
      return code;
    }
  }

  throw new Error('Failed to generate a unique Scan Code.');
}

export async function collectAllScanCodes(
  db: CheckRDatabase,
): Promise<Set<string>> {
  const students = await db.students.toArray();
  const codes = new Set<string>();
  for (const student of students) {
    codes.add(student.scanCode);
    for (const retired of student.retiredScanCodes) {
      codes.add(retired);
    }
  }
  return codes;
}
