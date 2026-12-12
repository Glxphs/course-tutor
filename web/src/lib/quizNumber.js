// Parse numeric literals only. Keep the original input for quiz feedback.
const literal = /^([+-]?)(\d+\.?\d*|\.\d+)(?:e([+-]?\d+))?$/i;

function decimal(text) {
  const match = literal.exec(text.trim());
  if (!match || !Number.isFinite(Number(text))) return null;
  const [, sign, mantissa, exponent = '0'] = match;
  if (Math.abs(Number(exponent)) > 400) return null;
  const digits = mantissa.split('.')[1]?.length || 0;
  const power = Number(exponent) - digits;
  const n = BigInt(sign + mantissa.replace('.', ''));
  if (n !== 0n && Number(text) === 0) return null;
  return { n: n * 10n ** BigInt(Math.max(0, power)), d: 10n ** BigInt(Math.max(0, -power)) };
}

export function quizNumber(answer) {
  if (typeof answer !== 'string' || answer.length > 120) return null;
  const parts = answer.replaceAll('\u2212', '-').replaceAll('\u2044', '/').split('/');
  if (parts.length > 2) return null;
  const a = decimal(parts[0]);
  const b = parts.length === 1 ? { n:1n, d:1n } : decimal(parts[1]);
  if (!a || !b || b.n === 0n) return null;
  const sign = b.n < 0n ? -1n : 1n;
  return { n:a.n*b.d*sign, d:a.d*b.n*sign };
}

export function withinTolerance(actual, value, tolerance) {
  // Compare the entered ratio directly to the decimal key and its inclusive bounds.
  const expected = decimal(String(value));
  const margin = decimal(String(tolerance));
  const delta = actual.n * expected.d - expected.n * actual.d;
  return (delta < 0n ? -delta : delta) * margin.d <= margin.n * actual.d * expected.d;
}
