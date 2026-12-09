import { assertNonNegativeSafeInt } from './validation';

/**
 * Deterministic hotel revenue KPI calculations in integer basis points and centavos.
 */

export interface RevenueKpiInput {
  totalRevenueCentavos: number;
  soldNights: number;
  physicalRoomNights: number;
}

export interface RevenueKpiOutput {
  occupancyBps: number;
  adrCentavos: number;
  revparCentavos: number;
}

/**
 * Computes occupancy (bps), ADR (centavos), and RevPAR (centavos) deterministically.
 */
export function computeRevenueKpis(input: RevenueKpiInput): RevenueKpiOutput {
  const { totalRevenueCentavos, soldNights, physicalRoomNights } = input;

  assertNonNegativeSafeInt(totalRevenueCentavos, 'totalRevenueCentavos');
  assertNonNegativeSafeInt(soldNights, 'soldNights');
  assertNonNegativeSafeInt(physicalRoomNights, 'physicalRoomNights');

  const occupancyBps =
    physicalRoomNights > 0 ? Math.round((soldNights * 10000) / physicalRoomNights) : 0;
  const adrCentavos = soldNights > 0 ? Math.round(totalRevenueCentavos / soldNights) : 0;
  const revparCentavos =
    physicalRoomNights > 0 ? Math.round(totalRevenueCentavos / physicalRoomNights) : 0;

  return {
    occupancyBps,
    adrCentavos,
    revparCentavos,
  };
}

export interface TotalRevenueKpiInput {
  roomRevenueCentavos: number;
  extrasRevenueCentavos: number;
  fnbRevenueCentavos: number;
  operatingExpensesCentavos: number;
  soldNights: number;
  physicalRoomNights: number;
}

export interface TotalRevenueKpiOutput extends RevenueKpiOutput {
  totalRevenueCentavos: number;
  trevparCentavos: number;
  grossOperatingProfitCentavos: number;
  gopparCentavos: number;
}

/**
 * Computes Total Hotel Revenue Management KPIs (TRevPAR and GOPPAR) deterministically
 * alongside room-only Occupancy, ADR, and RevPAR (Zheng & Forgacs, 2016; Lee et al., 2019).
 */
export function computeTotalRevenueKpis(input: TotalRevenueKpiInput): TotalRevenueKpiOutput {
  const {
    roomRevenueCentavos,
    extrasRevenueCentavos,
    fnbRevenueCentavos,
    operatingExpensesCentavos,
    soldNights,
    physicalRoomNights,
  } = input;

  assertNonNegativeSafeInt(roomRevenueCentavos, 'roomRevenueCentavos');
  assertNonNegativeSafeInt(extrasRevenueCentavos, 'extrasRevenueCentavos');
  assertNonNegativeSafeInt(fnbRevenueCentavos, 'fnbRevenueCentavos');
  assertNonNegativeSafeInt(operatingExpensesCentavos, 'operatingExpensesCentavos');
  assertNonNegativeSafeInt(soldNights, 'soldNights');
  assertNonNegativeSafeInt(physicalRoomNights, 'physicalRoomNights');

  const base = computeRevenueKpis({
    totalRevenueCentavos: roomRevenueCentavos,
    soldNights,
    physicalRoomNights,
  });

  const totalRevenueCentavos = roomRevenueCentavos + extrasRevenueCentavos + fnbRevenueCentavos;
  if (!Number.isSafeInteger(totalRevenueCentavos)) {
    throw new RangeError('totalRevenueCentavos exceeds MAX_SAFE_INTEGER');
  }

  const grossOperatingProfitCentavos = totalRevenueCentavos - operatingExpensesCentavos;
  const trevparCentavos =
    physicalRoomNights > 0 ? Math.round(totalRevenueCentavos / physicalRoomNights) : 0;
  const gopparCentavos =
    physicalRoomNights > 0
      ? Math.round(grossOperatingProfitCentavos / physicalRoomNights)
      : 0;

  return {
    ...base,
    totalRevenueCentavos,
    trevparCentavos,
    grossOperatingProfitCentavos,
    gopparCentavos,
  };
}
