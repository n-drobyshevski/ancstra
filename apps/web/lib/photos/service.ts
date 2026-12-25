/**
 * Photos of people: the only code that reads and writes `media`, `media_files`
 * and `media_persons`. Callers check permissions and write the activity log.
 */
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { DEFAULT_LIVING_THRESHOLD_YEARS, isPresumablyLiving, type Role } from '@ancstra/auth';
import {
  centralSchema,
  media,
  mediaFiles,
  mediaPersons,
  personNames,
  persons,
  withFamilyTransaction,
  type CentralDatabase,
  type FamilyDatabase,
} from '@ancstra/db';
import type { PhotoSize } from './constants';
import type { ProcessedPhoto } from './process';

export interface PersonPhoto {
  id: string;
  width: number;
  height: number;
  caption: string | null;
  createdAt: string;
}

export class PhotoNotFoundError extends Error {
  constructor(message = 'Photo not found') {
    super(message);
    this.name = 'PhotoNotFoundError';
  }
}

export interface PhotoRequester {
  role: Role;
  familyId: string;
  centralDb: CentralDatabase;
}

/**
 * Which of these photos `requester` must not see. Viewers get no media of living
 * people (ADR-009), and one living person in a photo hides it; every other
 * role sees everything.
 */
async function hiddenPhotos(db: FamilyDatabase, photoIds: string[], requester: PhotoRequester): Promise<Set<string>> {
  if (requester.role !== 'viewer' || photoIds.length === 0) return new Set();
  const family = await requester.centralDb
    .select({ years: centralSchema.familyRegistry.livingThresholdYears })
    .from(centralSchema.familyRegistry)
    .where(eq(centralSchema.familyRegistry.id, requester.familyId))
    .get();
  const threshold = family?.years ?? DEFAULT_LIVING_THRESHOLD_YEARS;
  const eventDate = (type: 'birth' | 'death') =>
    sql<number | null>`(SELECT MAX(e.date_sort) FROM events e WHERE e.person_id = persons.id AND e.event_type = ${type})`;
  const people = await db
    .select({
      photoId: mediaPersons.mediaId,
      isLiving: persons.isLiving,
      birth: eventDate('birth'),
      death: eventDate('death'),
    })
    .from(mediaPersons)
    .innerJoin(persons, eq(persons.id, mediaPersons.personId))
    // One parameter whatever the number of photos: a tree can have more than SQLite's variable limit.
    .where(sql`${mediaPersons.mediaId} IN (SELECT value FROM json_each(${JSON.stringify(photoIds)}))`)
    .all();
  return new Set(
    people
      .filter((p) =>
        isPresumablyLiving(
          { isLiving: p.isLiving, birthDateSort: p.birth ?? undefined, deathDateSort: p.death ?? undefined },
          threshold,
        ),
      )
      .map((p) => p.photoId),
  );
}

/** People in the photo who are still in the tree. Without any, the photo counts as gone. */
async function requirePeopleIn(db: FamilyDatabase, photoId: string): Promise<string[]> {
  const rows = await db
    .select({ id: persons.id })
    .from(mediaPersons)
    .innerJoin(persons, eq(persons.id, mediaPersons.personId))
    .where(and(eq(mediaPersons.mediaId, photoId), isNull(persons.deletedAt)))
    .all();
  if (rows.length === 0) throw new PhotoNotFoundError();
  return rows.map((r) => r.id);
}

/** Primary name of a person in the tree, or null when there is no such person. */
export async function findPersonName(db: FamilyDatabase, personId: string): Promise<string | null> {
  const row = await db
    .select({ given: personNames.givenName, surname: personNames.surname })
    .from(persons)
    .leftJoin(personNames, and(eq(personNames.personId, persons.id), eq(personNames.isPrimary, true)))
    .where(and(eq(persons.id, personId), isNull(persons.deletedAt)))
    .get();
  return row ? [row.given, row.surname].filter(Boolean).join(' ') : null;
}

/** A person's photos. The first one is their picture: the chosen portrait, else the oldest. */
export async function listPersonPhotos(
  db: FamilyDatabase,
  personId: string,
  requester: PhotoRequester,
): Promise<PersonPhoto[]> {
  const rows = await db
    .select({
      id: media.id,
      width: media.width,
      height: media.height,
      caption: media.caption,
      createdAt: media.createdAt,
    })
    .from(mediaPersons)
    .innerJoin(media, eq(media.id, mediaPersons.mediaId))
    .innerJoin(persons, eq(persons.id, mediaPersons.personId))
    .where(and(eq(mediaPersons.personId, personId), isNull(persons.deletedAt)))
    .orderBy(desc(mediaPersons.isPortrait), asc(media.createdAt), asc(media.id))
    .all();
  const hidden = await hiddenPhotos(db, rows.map((r) => r.id), requester);
  return rows.filter((r) => !hidden.has(r.id));
}

/** The picture of everyone in the tree who has one: person id to photo id. Same choice as `listPersonPhotos`. */
export async function listPortraits(db: FamilyDatabase, requester: PhotoRequester): Promise<Record<string, string>> {
  const rows = await db
    .select({ personId: mediaPersons.personId, photoId: mediaPersons.mediaId })
    .from(mediaPersons)
    .innerJoin(media, eq(media.id, mediaPersons.mediaId))
    .innerJoin(persons, eq(persons.id, mediaPersons.personId))
    .where(isNull(persons.deletedAt))
    .orderBy(desc(mediaPersons.isPortrait), asc(media.createdAt), asc(media.id))
    .all();
  const hidden = await hiddenPhotos(db, rows.map((r) => r.photoId), requester);
  const portraits: Record<string, string> = {};
  for (const { personId, photoId } of rows) {
    if (!hidden.has(photoId)) portraits[personId] ??= photoId;
  }
  return portraits;
}

export async function readPhoto(
  db: FamilyDatabase,
  photoId: string,
  size: PhotoSize,
  requester: PhotoRequester,
): Promise<{ mimeType: string; bytes: Buffer }> {
  await requirePeopleIn(db, photoId);
  // Same answer as for a photo that isn't there, so nobody learns that one is.
  if ((await hiddenPhotos(db, [photoId], requester)).has(photoId)) throw new PhotoNotFoundError();
  const row = await db
    .select({ mimeType: media.mimeType, bytes: size === 'thumb' ? mediaFiles.thumb : mediaFiles.full })
    .from(mediaFiles)
    .innerJoin(media, eq(media.id, mediaFiles.mediaId))
    .where(eq(mediaFiles.mediaId, photoId))
    .get();
  if (!row) throw new PhotoNotFoundError();
  return row;
}

export interface NewPhotoMeta {
  fileName: string;
  userId: string;
  caption?: string | null;
}

export function addPhoto(
  db: FamilyDatabase,
  personId: string,
  photo: ProcessedPhoto,
  meta: NewPhotoMeta,
): Promise<PersonPhoto> {
  return withFamilyTransaction(db, (tx) => insertPhoto(tx, personId, photo, meta));
}

/** `addPhoto` for a caller that writes more in the same transaction. */
export async function insertPhoto(
  tx: FamilyDatabase,
  personId: string,
  photo: ProcessedPhoto,
  meta: NewPhotoMeta,
): Promise<PersonPhoto> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const caption = meta.caption || null;
  await tx.insert(media).values({
    id,
    fileName: meta.fileName,
    mimeType: photo.mimeType,
    fileSize: photo.full.byteLength,
    width: photo.width,
    height: photo.height,
    caption,
    createdBy: meta.userId,
    createdAt: now,
    updatedAt: now,
  }).run();
  await tx.insert(mediaFiles).values({ mediaId: id, thumb: photo.thumb, full: photo.full }).run();
  await tx.insert(mediaPersons).values({ mediaId: id, personId }).run();
  return { id, width: photo.width, height: photo.height, caption, createdAt: now };
}

/** The person's photo that is this very image, if they already have it. */
export async function findSamePhoto(db: FamilyDatabase, personId: string, photo: ProcessedPhoto): Promise<string | null> {
  const row = await db
    .select({ id: media.id })
    .from(mediaPersons)
    .innerJoin(media, eq(media.id, mediaPersons.mediaId))
    .innerJoin(mediaFiles, eq(mediaFiles.mediaId, media.id))
    // The size first, so the bytes are compared only for a photo that could match.
    .where(and(eq(mediaPersons.personId, personId), eq(media.fileSize, photo.full.byteLength), eq(mediaFiles.full, photo.full)))
    .get();
  return row?.id ?? null;
}

export async function setPortrait(db: FamilyDatabase, personId: string, photoId: string): Promise<void> {
  if (!(await requirePeopleIn(db, photoId)).includes(personId)) throw new PhotoNotFoundError();
  await withFamilyTransaction(db, async (tx) => {
    // Clear first: one portrait per person is a unique index.
    await tx.update(mediaPersons).set({ isPortrait: false }).where(eq(mediaPersons.personId, personId)).run();
    await tx
      .update(mediaPersons)
      .set({ isPortrait: true })
      .where(and(eq(mediaPersons.personId, personId), eq(mediaPersons.mediaId, photoId)))
      .run();
  });
}

export async function setCaption(db: FamilyDatabase, photoId: string, caption: string | null): Promise<void> {
  await requirePeopleIn(db, photoId);
  await db.update(media).set({ caption, updatedAt: new Date().toISOString() }).where(eq(media.id, photoId)).run();
}

/** Deletes the photo and its bytes for good. Returns the people who were in it. */
export async function deletePhoto(db: FamilyDatabase, photoId: string): Promise<string[]> {
  const people = await requirePeopleIn(db, photoId);
  await withFamilyTransaction(db, (tx) => removePhoto(tx, photoId));
  return people;
}

/** The delete itself, for a caller that writes more in the same transaction. */
export async function removePhoto(tx: FamilyDatabase, photoId: string): Promise<void> {
  // Children first, by hand: SQLite only cascades when foreign keys are switched on for the connection.
  await tx.delete(mediaFiles).where(eq(mediaFiles.mediaId, photoId)).run();
  await tx.delete(mediaPersons).where(eq(mediaPersons.mediaId, photoId)).run();
  await tx.delete(media).where(eq(media.id, photoId)).run();
}
