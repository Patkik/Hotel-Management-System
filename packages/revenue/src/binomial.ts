/**
 * Log-space Lanczos Gamma approximation and exact Binomial upper-tail helper.
 */

const LANCZOS_G = 7;
const LANCZOS_COEFFS = [
  0.9999999999998099,
  676.5203681218851,
  -1259.1392167224028,
  771.3234287776531,
  -176.6150291621406,
  12.507343278686905,
  -0.13857109526572012,
  9.984369578019572e-6,
  1.5056327351493116e-7,
] as const;

/**
 * Natural logarithm of the Gamma function via Lanczos approximation.
 */
export function lgamma(z: number): number {
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
  }
  const shifted = z - 1;
  let x = LANCZOS_COEFFS[0];
  for (let i = 1; i < LANCZOS_COEFFS.length; i++) {
    x += LANCZOS_COEFFS[i]! / (shifted + i);
  }
  const t = shifted + LANCZOS_G + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (shifted + 0.5) * Math.log(t) - t + Math.log(x);
}

/**
 * Computes P(Binomial(totalBookings, p) > threshold) using log-Gamma PMFs.
 * Assumes 0 < p < 1 and non-negative integer parameters.
 */
export function binomialTailAbove(
  totalBookings: number,
  threshold: number,
  p: number,
): number {
  if (threshold >= totalBookings) {
    return 0;
  }

  const logP = Math.log(p);
  const logOneMinusP = Math.log(1 - p);
  const logFactN = lgamma(totalBookings + 1);
  let tail = 0;

  for (let k = threshold + 1; k <= totalBookings; k++) {
    const logChoose = logFactN - lgamma(k + 1) - lgamma(totalBookings - k + 1);
    const logPmf = logChoose + k * logP + (totalBookings - k) * logOneMinusP;
    tail += Math.exp(logPmf);
  }

  return tail;
}
