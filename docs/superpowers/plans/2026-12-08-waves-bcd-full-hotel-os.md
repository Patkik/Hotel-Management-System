# Waves B, C & D — Full Boutique Hotel OS Implementation Plan

**Goal:** Complete all remaining research-backed hotel operational subsystems across `@hms/revenue`, `@hms/domain`, `firestore.rules`, `@hms/functions`, and `@hms/web` while preserving 100% of `AGENTS.md` invariants.

**Global Constraints:**
- Acyclic workspace DAG (`@hms/revenue` -> `@hms/domain` -> `@hms/functions` & `@hms/web`).
- Integer PHP centavos only (`currency: 'PHP'`); PayMongo API v2 exclusive payment rail + atomic Room-Folio transfers; pure deterministic OR math only; Staff-Only Room Visualization Firewall strictly enforced; only `firestore-rules-author` edits `firestore.rules` & `tests/rules/firestore.rules.test.ts`.
- All mutations enforce sorted-path `txGetAllSorted`, `idempotency/{key}`, locked business-day guards where financial, and append-only `auditLogs`.

## Wave Decomposition

### Wave B — Guest CRM, Group Blocks & Split Folios, e-Concierge / Dispatch / Bell Desk, OTA Channel & Promo Controls
- **`@hms/revenue`:** `evaluateGroupDisplacement`, `computeNetChannelRevpar`, `applyPromoCodeCentavos`.
- **`@hms/domain`:** `GuestProfileDoc`, `GroupBlockDoc`, `ConciergeTicketDoc` (+ FSM), `ChannelConnectionDoc`, `PromoCodeDoc`, RFC 5545 `buildCategoryIcalFeed`.
- **`@hms/functions`:** `upsertGuestProfile`, `exportGuestData`, `anonymizeGuestPii`, `createGroupBlock`, `pickUpGroupRoom`, `releaseGroupBlock`, `createConciergeTicket`, `createPublicConciergeRequest`, `advanceConciergeTicket`, `upsertChannelConnection`, `ingestOtaReservation`, `getCategoryIcalFeed`, `upsertPromoCode`, `validatePublicPromoCode`.
- **`@hms/web`:** `/admin/guests`, `/admin/groups`, `/admin/concierge`, `/admin/channels`, `/stay/[token]` e-Concierge requests, `/book` Promo Code redemption.

### Wave C — Function Spaces (`MICE` BEOs + `RevPASM`), Spa Scheduling (`RevPATH`), Housekeeping QA / Credits / Work Orders / Lost & Found / Minibar Sync & Stockroom Par Inventory
- **`@hms/revenue`:** `computeRevPasm`, `computeRevPath`, `balanceHousekeepingWorkloads`.
- **`@hms/domain`:** `FunctionSpaceDoc`, `EventBookingDoc`, `SpaTreatmentDoc`, `SpaTherapistDoc`, `SpaAppointmentDoc`, `WorkOrderDoc`, `LostFoundItemDoc`, `StockItemDoc`, `StockMovementDoc`.
- **`@hms/functions`:** `createEventBooking`, `updateEventBookingStatus`, `getEventYieldAnalytics`, `createSpaAppointment`, `createPublicSpaBooking`, `advanceSpaAppointmentStatus`, `getSpaYieldAnalytics`, `inspectHousekeepingRoom`, `autoBalanceHousekeeping`, `logMinibarConsumption`, `createWorkOrder`, `advanceWorkOrderStatus`, `createLostFoundItem`, `claimLostFoundItem`, `upsertStockItem`, `recordStockMovement`.
- **`@hms/web`:** `/admin/events`, `/admin/spa`, `/admin/stockroom`, enhanced `/admin/housekeeping` & `/hk` (QA inspect, auto-balance, minibar tap, work orders, lost & found).

### Wave D — Live Stay Restrictions (CTA/CTD/Max-LOS/Stop-Sell/EMSR-b Fence), USALI & GOPPAR Export, Admin Settings & Staff Roster, Shift Handover, Emergency Muster Manifest, Eco/DOT Stats, Offline Mutation Queue & EN/FIL i18n
- **`@hms/domain`:** `StayRestrictionDoc` + `evaluateStayRestrictions`, `DepartmentExpenseDoc` + `buildUsaliReportCsv`, `ShiftHandoverDoc`, `EcoUtilityLogDoc` + `buildEmergencyMusterList` + `buildDotTourismSummary`, `en`/`tl` dictionary.
- **`@hms/functions`:** `updatePropertySettings`, `listStaffDirectory`, `upsertStayRestriction` (live-enforced in `storefront.ts`), `recordDepartmentExpense`, `getUsaliReport`, `createShiftHandover`, `acknowledgeShiftHandover`, `recordEcoUtilityLog`, `getGovernanceReports`.
- **`@hms/web`:** `/admin/settings` (Settings, Staff Roster, Shift Handover, Emergency Muster Modal, DOT/Eco Reports), `/admin/revenue` (Stay Restrictions + USALI/GOPPAR CSV Export), EN/FIL locale switcher & `useOfflineQueue`.
