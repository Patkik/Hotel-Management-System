import {
  AnonymizeGuestPiiSchema,
  ExportGuestDataSchema,
  normalizeGuestEmailId,
  UpsertGuestProfileSchema,
  type AnonymizeGuestPiiResponse,
  type BookingDoc,
  type ConciergeTicketDoc,
  type ExportGuestDataResponse,
  type GuestProfileDoc,
  type UpsertGuestProfileResponse,
} from '@hms/domain';
import type { DocumentReference } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireStaff } from '../auth/rbac';
import { FieldValue, db } from '../firebase';
import {
  checkIdempotencySnap,
  computeRequestHash,
  parseSchema,
  txGetAllSorted,
  writeAuditLog,
  writeIdempotencyCompleted,
} from '../transactions/slotLock';

export const upsertGuestProfile = onCall(
  async (request): Promise<UpsertGuestProfileResponse> => {
    const input = parseSchema(UpsertGuestProfileSchema, request.data);
    const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const guestId = input.guestId ?? normalizeGuestEmailId(input.email);
    const guestRef = propRef.collection('guests').doc(guestId);
    const idemRef = input.idempotencyKey
      ? propRef.collection('idempotency').doc(`crm_upsert_${input.idempotencyKey}`)
      : null;
    const requestHash = computeRequestHash({
      operation: 'upsertGuestProfile',
      propertyId: input.propertyId,
      guestId,
      fullName: input.fullName,
      email: input.email.toLowerCase(),
      vipTier: input.vipTier,
      blacklisted: input.blacklisted ?? false,
    });

    return db.runTransaction(async (tx) => {
      const refs: DocumentReference[] = [propRef, guestRef];
      if (idemRef) refs.push(idemRef);
      const snaps = await txGetAllSorted(tx, refs);

      if (idemRef) {
        const cached = checkIdempotencySnap<UpsertGuestProfileResponse>(
          snaps.get(idemRef.path)!,
          requestHash,
        );
        if (cached) return cached;
      }

      if (!snaps.get(propRef.path)?.exists) {
        throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
      }

      const existingSnap = snaps.get(guestRef.path)!;
      const existing = existingSnap.exists ? (existingSnap.data() as GuestProfileDoc) : null;
      const created = !existing;

      const profile: GuestProfileDoc = {
        id: guestId,
        propertyId: input.propertyId,
        fullName: input.fullName,
        email: input.email.toLowerCase(),
        phone: input.phone,
        nationality: input.nationality ?? existing?.nationality ?? 'PH',
        vipTier: input.vipTier,
        blacklisted: input.blacklisted ?? existing?.blacklisted ?? false,
        blacklistReason:
          input.blacklisted === false
            ? null
            : (input.blacklistReason ?? existing?.blacklistReason ?? null),
        preferences: input.preferences ?? existing?.preferences ?? [],
        notes: input.notes ?? existing?.notes ?? '',
        stayCount: existing?.stayCount ?? 0,
        lifetimeSpendCentavos: existing?.lifetimeSpendCentavos ?? 0,
        lastStayDate: existing?.lastStayDate ?? null,
        anonymized: existing?.anonymized ?? false,
        createdAt: null,
        updatedAt: null,
      };

      tx.set(
        guestRef,
        {
          ...profile,
          createdAt: existing?.createdAt ?? FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: created ? 'crm.guest_created' : 'crm.guest_updated',
        targetPath: guestRef.path,
        metadata: {
          guestId,
          vipTier: profile.vipTier,
          blacklisted: profile.blacklisted,
        },
      });

      const response: UpsertGuestProfileResponse = {
        profile: { ...profile, createdAt: null, updatedAt: null },
        created,
      };

      if (idemRef && input.idempotencyKey) {
        writeIdempotencyCompleted(tx, idemRef, {
          key: `crm_upsert_${input.idempotencyKey}`,
          uid: staff.uid,
          operation: 'upsertGuestProfile',
          requestHash,
          result: response,
        });
      }

      return response;
    });
  },
);

export const exportGuestData = onCall(async (request): Promise<ExportGuestDataResponse> => {
  const input = parseSchema(ExportGuestDataSchema, request.data);
  const staff = requireStaff(request, ['admin', 'owner'], input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const guestRef = propRef.collection('guests').doc(input.guestId);
  const guestSnap = await guestRef.get();
  if (!guestSnap.exists) {
    throw new HttpsError('not-found', `Guest profile '${input.guestId}' not found`);
  }
  const profile = guestSnap.data() as GuestProfileDoc;

  const [bookingsByIdSnap, bookingsByEmailSnap] = await Promise.all([
    propRef.collection('bookings').where('guestProfileId', '==', input.guestId).get(),
    propRef.collection('bookings').where('guest.email', '==', profile.email).get(),
  ]);

  const bookingMap = new Map<string, BookingDoc>();
  for (const doc of [...bookingsByIdSnap.docs, ...bookingsByEmailSnap.docs]) {
    bookingMap.set(doc.id, doc.data() as BookingDoc);
  }
  const bookings = [...bookingMap.values()];
  const bookingIds = new Set(bookings.map((b) => b.id));

  const ticketsSnap = await propRef.collection('conciergeTickets').get();
  const tickets: ExportGuestDataResponse['conciergeTickets'] = [];
  for (const doc of ticketsSnap.docs) {
    const ticket = doc.data() as ConciergeTicketDoc;
    if (
      (ticket.bookingId && bookingIds.has(ticket.bookingId)) ||
      ticket.guestName.toLowerCase() === profile.fullName.toLowerCase()
    ) {
      tickets.push({
        ticketNumber: ticket.ticketNumber,
        kind: ticket.kind,
        title: ticket.title,
        status: ticket.status,
      });
    }
  }

  await db.runTransaction(async (tx) => {
    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: 'crm.guest_data_exported',
      targetPath: guestRef.path,
      metadata: {
        guestId: input.guestId,
        bookingsCount: bookings.length,
        ticketsCount: tickets.length,
      },
    });
  });

  return {
    exportedAtIso: new Date().toISOString(),
    dpaNotice:
      'Prepared under Philippine Data Privacy Act of 2012 (RA 10173) Subject Access Request guidelines.',
    profile: { ...profile, createdAt: null, updatedAt: null },
    bookings: bookings.map((b) => ({
      bookingId: b.id,
      confirmationCode: b.confirmationCode,
      checkIn: b.checkIn,
      checkOut: b.checkOut,
      status: b.status,
      totalCentavos: b.totalCentavos,
    })),
    conciergeTickets: tickets,
  };
});

export const anonymizeGuestPii = onCall(async (request): Promise<AnonymizeGuestPiiResponse> => {
  const input = parseSchema(AnonymizeGuestPiiSchema, request.data);
  const staff = requireStaff(request, ['admin', 'owner'], input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const guestRef = propRef.collection('guests').doc(input.guestId);
  const idemKey = `crm_anon_${input.idempotencyKey}`;
  const idemRef = propRef.collection('idempotency').doc(idemKey);
  const requestHash = computeRequestHash({
    operation: 'anonymizeGuestPii',
    propertyId: input.propertyId,
    guestId: input.guestId,
    reason: input.reason,
  });

  const preGuestSnap = await guestRef.get();
  if (!preGuestSnap.exists) {
    throw new HttpsError('not-found', `Guest profile '${input.guestId}' not found`);
  }
  const preProfile = preGuestSnap.data() as GuestProfileDoc;

  const [bookingsByIdSnap, bookingsByEmailSnap] = await Promise.all([
    propRef.collection('bookings').where('guestProfileId', '==', input.guestId).limit(50).get(),
    propRef.collection('bookings').where('guest.email', '==', preProfile.email).limit(50).get(),
  ]);
  const bookingRefMap = new Map<string, DocumentReference>();
  for (const doc of [...bookingsByIdSnap.docs, ...bookingsByEmailSnap.docs]) {
    bookingRefMap.set(doc.ref.path, doc.ref);
  }
  const bookingRefs = [...bookingRefMap.values()];

  return db.runTransaction(async (tx) => {
    const snaps = await txGetAllSorted(tx, [idemRef, guestRef, ...bookingRefs]);
    const cached = checkIdempotencySnap<AnonymizeGuestPiiResponse>(
      snaps.get(idemRef.path)!,
      requestHash,
    );
    if (cached) return cached;

    const guestSnap = snaps.get(guestRef.path)!;
    if (!guestSnap.exists) {
      throw new HttpsError('not-found', `Guest profile '${input.guestId}' not found`);
    }

    const anonymizedAtIso = new Date().toISOString();
    const redactedEmail = `redacted+${input.guestId}@anonymized.local`;

    tx.update(guestRef, {
      fullName: 'Anonymized Guest',
      email: redactedEmail,
      phone: 'REDACTED',
      preferences: [],
      notes: '',
      anonymized: true,
      anonymizedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    let anonymizedBookingsCount = 0;
    for (const bRef of bookingRefs) {
      const bSnap = snaps.get(bRef.path);
      if (bSnap?.exists) {
        tx.update(bRef, {
          guest: {
            fullName: 'Anonymized Guest',
            surnameLower: 'anonymized',
            email: redactedEmail,
            phone: 'REDACTED',
          },
          updatedAt: FieldValue.serverTimestamp(),
        });
        anonymizedBookingsCount += 1;
      }
    }

    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: 'crm.guest_pii_anonymized',
      targetPath: guestRef.path,
      metadata: {
        guestId: input.guestId,
        reason: input.reason,
        anonymizedBookingsCount,
      },
    });

    const response: AnonymizeGuestPiiResponse = {
      guestId: input.guestId,
      anonymizedBookingsCount,
      anonymizedAtIso,
    };

    writeIdempotencyCompleted(tx, idemRef, {
      key: idemKey,
      uid: staff.uid,
      operation: 'anonymizeGuestPii',
      requestHash,
      result: response,
    });

    return response;
  });
});
