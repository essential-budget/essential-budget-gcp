export function assertNoEmDash(
  value: string,
  label = 'Generated output',
): void {
  if (/[\u2013\u2014]/u.test(value)) {
    throw new Error(`${label} contains a forbidden Unicode dash`);
  }
}
