import { createHash } from 'node:crypto';
import { and, asc, eq, isNull, notExists, sql } from 'drizzle-orm';
import type { SessionUser } from '../../shared/schemas/auth.js';
import {
  MAX_IMAGE_BYTES,
  MAX_IMAGES_PER_SHEET,
  resolveImages,
  sniffImageMime,
  type DocImage,
  type StoredPlacement,
  type MoveSheetImageInput,
  type UploadSheetImageInput,
} from '../../shared/sheet-images.js';
import type { Database } from '../db/client.js';
import { orUntilMigrated } from '../db/tolerant.js';
import { masterColumns, masterRows, masterSheetImages, masterSheets, sheetImages, vendorSheets, vendorWorkbookUsers, vendorWorkbooks } from '../db/schema/index.js';
import { conflict, notFound, validationFailed } from '../http/errors.js';
import { recordActivity } from './audit.js';
import type { AuditMeta } from './admin.js';

/*
 * Pictures in worksheets. Stored once per distinct picture; placed per master worksheet. Read paths use orUntilMigrated: until the
 * guarded migration (0015) has been applied, worksheets simply open without their pictures.
 */

/** The placements of a master sheet, resolved against the sheet's current columns and rows (a picture follows the cell it starts in). */
export async function listSheetImages(db: Database, masterSheetId: string, columnIds: readonly string[], rowIds: readonly string[]): Promise<DocImage[]> {
  const rows = await orUntilMigrated(
    () =>
      db
        .select({
          id: masterSheetImages.id,
          imageId: masterSheetImages.imageId,
          columnId: masterSheetImages.columnId,
          rowId: masterSheetImages.rowId,
          columnIndex: masterSheetImages.columnIndex,
          rowIndex: masterSheetImages.rowIndex,
          colOffset: masterSheetImages.colOffset,
          rowOffset: masterSheetImages.rowOffset,
          width: masterSheetImages.width,
          height: masterSheetImages.height,
        })
        .from(masterSheetImages)
        .where(eq(masterSheetImages.masterSheetId, masterSheetId))
        .orderBy(asc(masterSheetImages.createdAt), asc(masterSheetImages.id)),
    async () => [] as StoredPlacement[],
  );
  return resolveImages(rows, columnIds, rowIds);
}

/** Stores one (already shrunk) picture and places it in a master worksheet. */
export async function addSheetImage(db: Database, masterSheetId: string, input: UploadSheetImageInput, actor: SessionUser, meta: AuditMeta) {
  const bytes = Buffer.from(input.data, 'base64');
  if (bytes.length === 0) throw validationFailed('The picture is empty.');
  if (bytes.length > MAX_IMAGE_BYTES) throw validationFailed(`The picture is larger than ${(MAX_IMAGE_BYTES / 1_000_000).toFixed(1)} MB after shrinking.`);
  const kind = sniffImageMime(bytes);
  if (!kind || kind !== input.mime) throw validationFailed('The file is not a PNG, JPEG or WebP picture.');
  const sha256 = createHash('sha256').update(bytes).digest('hex');

  const [sheet] = await db.select({ id: masterSheets.id, masterWorkbookId: masterSheets.masterWorkbookId, archivedAt: masterSheets.archivedAt }).from(masterSheets).where(eq(masterSheets.id, masterSheetId)).limit(1);
  if (!sheet) throw notFound('Sheet not found');
  if (sheet.archivedAt) throw conflict('This worksheet is archived.');

  // The cell the picture starts in must belong to this sheet.
  if (input.columnId) {
    const [c] = await db.select({ id: masterColumns.id }).from(masterColumns).where(and(eq(masterColumns.id, input.columnId), eq(masterColumns.sheetId, masterSheetId), isNull(masterColumns.archivedAt))).limit(1);
    if (!c) throw validationFailed('The picture refers to a column that is not in this worksheet.');
  }
  if (input.rowId) {
    const [r] = await db.select({ id: masterRows.id }).from(masterRows).where(and(eq(masterRows.id, input.rowId), eq(masterRows.sheetId, masterSheetId), isNull(masterRows.archivedAt))).limit(1);
    if (!r) throw validationFailed('The picture refers to a row that is not in this worksheet.');
  }
  const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(masterSheetImages).where(eq(masterSheetImages.masterSheetId, masterSheetId));
  if (n >= MAX_IMAGES_PER_SHEET) throw conflict(`A worksheet can hold at most ${MAX_IMAGES_PER_SHEET} pictures.`);

  await db
    .insert(sheetImages)
    .values({ sha256, mime: input.mime, width: input.width, height: input.height, bytes: bytes.length, data: input.data })
    .onConflictDoNothing({ target: sheetImages.sha256 });
  const [stored] = await db.select({ id: sheetImages.id }).from(sheetImages).where(eq(sheetImages.sha256, sha256)).limit(1);
  if (!stored) throw conflict('The picture could not be stored.');

  const [placement] = await db
    .insert(masterSheetImages)
    .values({
      masterSheetId,
      imageId: stored.id,
      columnId: input.columnId ?? null,
      rowId: input.rowId ?? null,
      columnIndex: input.col,
      rowIndex: input.row,
      colOffset: input.colOffset,
      rowOffset: input.rowOffset,
      width: input.displayWidth,
      height: input.displayHeight,
    })
    .returning({ id: masterSheetImages.id });
  await recordActivity(db, {
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'master_sheet.image_added',
    entityType: 'master_sheet',
    entityId: masterSheetId,
    masterWorkbookId: sheet.masterWorkbookId,
    metadata: { imageId: stored.id, bytes: bytes.length, mime: input.mime },
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    requestId: meta.requestId,
  });
  return { placementId: placement!.id, imageId: stored.id };
}

/**
 * The bytes of one picture, for a signed-in user who may see it: an Admin always; a vendor user only when a workbook allotted to them
 * contains a worksheet that holds the picture. Anyone else gets the same 404 as for a picture that does not exist.
 */
export async function getImageForUser(db: Database, user: SessionUser, imageId: string): Promise<{ mime: string; data: Buffer }> {
  if (user.role !== 'ADMIN') {
    const [grant] = await db
      .select({ id: masterSheetImages.id })
      .from(masterSheetImages)
      .innerJoin(vendorSheets, eq(vendorSheets.masterSheetId, masterSheetImages.masterSheetId))
      .innerJoin(vendorWorkbooks, eq(vendorWorkbooks.id, vendorSheets.vendorWorkbookId))
      .innerJoin(vendorWorkbookUsers, eq(vendorWorkbookUsers.vendorWorkbookId, vendorWorkbooks.id))
      .where(and(eq(masterSheetImages.imageId, imageId), eq(vendorWorkbookUsers.userId, user.id), eq(vendorWorkbooks.vendorId, user.vendor?.id ?? '00000000-0000-0000-0000-000000000000')))
      .limit(1);
    if (!grant) throw notFound();
  }
  const [img] = await db.select({ mime: sheetImages.mime, data: sheetImages.data }).from(sheetImages).where(eq(sheetImages.id, imageId)).limit(1);
  if (!img) throw notFound();
  return { mime: img.mime, data: Buffer.from(img.data, 'base64') };
}

async function placementOf(db: Database, masterSheetId: string, placementId: string) {
  const [p] = await db
    .select({ id: masterSheetImages.id, imageId: masterSheetImages.imageId })
    .from(masterSheetImages)
    .where(and(eq(masterSheetImages.id, placementId), eq(masterSheetImages.masterSheetId, masterSheetId)))
    .limit(1);
  if (!p) throw notFound('Picture not found');
  return p;
}

/** The Admin moved (or resized) a picture: store its new place. The cell it starts in is found from the position, so it keeps following that cell. */
export async function moveSheetImage(db: Database, masterSheetId: string, placementId: string, input: MoveSheetImageInput, actor: SessionUser, meta: AuditMeta) {
  const [sheet] = await db.select({ masterWorkbookId: masterSheets.masterWorkbookId, archivedAt: masterSheets.archivedAt }).from(masterSheets).where(eq(masterSheets.id, masterSheetId)).limit(1);
  if (!sheet) throw notFound('Sheet not found');
  if (sheet.archivedAt) throw conflict('This worksheet is archived.');
  await placementOf(db, masterSheetId, placementId);
  const [cols, rows] = await Promise.all([
    db.select({ id: masterColumns.id }).from(masterColumns).where(and(eq(masterColumns.sheetId, masterSheetId), isNull(masterColumns.archivedAt))).orderBy(asc(masterColumns.position), asc(masterColumns.createdAt)),
    db.select({ id: masterRows.id }).from(masterRows).where(and(eq(masterRows.sheetId, masterSheetId), isNull(masterRows.archivedAt))).orderBy(asc(masterRows.position), asc(masterRows.createdAt)),
  ]);
  await db
    .update(masterSheetImages)
    .set({
      columnId: cols[input.col]?.id ?? null,
      rowId: rows[input.row]?.id ?? null,
      columnIndex: input.col,
      rowIndex: input.row,
      colOffset: input.colOffset,
      rowOffset: input.rowOffset,
      width: input.displayWidth,
      height: input.displayHeight,
    })
    .where(eq(masterSheetImages.id, placementId));
  await recordActivity(db, {
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'master_sheet.image_moved',
    entityType: 'master_sheet',
    entityId: masterSheetId,
    masterWorkbookId: sheet.masterWorkbookId,
    metadata: { placementId },
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    requestId: meta.requestId,
  });
  return { placementId };
}

/** Removes a picture from a worksheet. The stored bytes are removed too once no worksheet uses them. */
export async function deleteSheetImage(db: Database, masterSheetId: string, placementId: string, actor: SessionUser, meta: AuditMeta) {
  const [sheet] = await db.select({ masterWorkbookId: masterSheets.masterWorkbookId, archivedAt: masterSheets.archivedAt }).from(masterSheets).where(eq(masterSheets.id, masterSheetId)).limit(1);
  if (!sheet) throw notFound('Sheet not found');
  if (sheet.archivedAt) throw conflict('This worksheet is archived.');
  const p = await placementOf(db, masterSheetId, placementId);
  await db.delete(masterSheetImages).where(eq(masterSheetImages.id, placementId));
  await db.delete(sheetImages).where(and(eq(sheetImages.id, p.imageId), notExists(db.select({ x: masterSheetImages.id }).from(masterSheetImages).where(eq(masterSheetImages.imageId, p.imageId)))));
  await recordActivity(db, {
    actorUserId: actor.id,
    actorRole: actor.role,
    action: 'master_sheet.image_removed',
    entityType: 'master_sheet',
    entityId: masterSheetId,
    masterWorkbookId: sheet.masterWorkbookId,
    metadata: { placementId, imageId: p.imageId },
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    requestId: meta.requestId,
  });
  return { placementId };
}
