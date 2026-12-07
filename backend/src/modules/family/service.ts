import { Prisma } from "../../generated/prisma/client.ts";
import type { PrismaClient } from "../../generated/prisma/client.ts";
import { HttpError } from "../../middleware/errors.ts";
import { removeMedia } from "../../storage/local.ts";
import type { LocalStorage } from "../../storage/local.ts";
import { openStoredMedia } from "../../storage/media-response.ts";
import { newImageMedia, writeMedia } from "../../storage/media-write.ts";
import type { ImagePair } from "../../storage/media-write.ts";

type MemberMetadata = { name?: string; relationship?: string; description?: string | null };
const memberFields = {
  id: true, name: true, relationship: true, description: true, createdAt: true, updatedAt: true,
} as const;
const mediaFields = { imageKey: true, thumbnailKey: true } as const;

function memberDto(member: Prisma.FamilyMemberGetPayload<{ select: typeof memberFields }>) {
  return {
    ...member,
    createdAt: member.createdAt.toISOString(),
    updatedAt: member.updatedAt.toISOString(),
    imageUrl: `/api/family/${member.id}/image`,
    thumbnailUrl: `/api/family/${member.id}/thumbnail`,
  };
}

function missingMember() {
  return new HttpError(404, "NOT_FOUND", "Family member not found.");
}

function handleMissingMember(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") throw missingMember();
  throw error;
}

export async function listMembers(database: PrismaClient, familyId: string) {
  const members = await database.familyMember.findMany({
    where: { familyId }, select: memberFields, orderBy: [{ name: "asc" }, { id: "asc" }],
  });
  return members.map(memberDto);
}

export async function getMember(database: PrismaClient, familyId: string, id: string) {
  const member = await database.familyMember.findUnique({ where: { id, familyId }, select: memberFields });
  if (!member) throw missingMember();
  return memberDto(member);
}

export async function createMember(
  database: PrismaClient, storage: LocalStorage, familyId: string,
  metadata: MemberMetadata & { name: string; relationship: string }, images: ImagePair, signal: AbortSignal, id?: string,
) {
  const { imageKey, thumbnailKey, files } = newImageMedia(images);
  const member = await writeMedia(database, storage, files, signal, (transaction) => transaction.familyMember.create({
    data: { id, familyId, ...metadata, imageKey, thumbnailKey }, select: memberFields,
  }));
  return memberDto(member);
}

export async function updateMember(database: PrismaClient, familyId: string, id: string, metadata: MemberMetadata) {
  const member = await database.familyMember.update({
    where: { id, familyId }, data: metadata, select: memberFields,
  }).catch(handleMissingMember);
  return memberDto(member);
}

export async function getMemberMediaKeys(database: Prisma.TransactionClient, familyId: string, id: string) {
  const keys = await database.familyMember.findUnique({ where: { id, familyId }, select: mediaFields });
  if (!keys) throw missingMember();
  return keys;
}

export async function replacePortrait(
  database: PrismaClient, storage: LocalStorage, familyId: string, id: string,
  previous: Awaited<ReturnType<typeof getMemberMediaKeys>>, images: ImagePair, signal: AbortSignal,
) {
  const { imageKey, thumbnailKey, files } = newImageMedia(images);
  const member = await writeMedia(database, storage, files, signal, async (transaction) => {
    const updated = await transaction.familyMember.updateManyAndReturn({
      where: { id, familyId, ...previous }, data: { imageKey, thumbnailKey }, select: memberFields,
    });
    if (updated.length === 0) {
      await getMemberMediaKeys(transaction, familyId, id);
      throw new HttpError(409, "CONFLICT", "The portrait has changed.");
    }
    return updated[0];
  });
  await removeMedia(storage, [previous.imageKey, previous.thumbnailKey]);
  return memberDto(member);
}

export async function deleteMember(database: PrismaClient, storage: LocalStorage, familyId: string, id: string) {
  const keys = await database.familyMember.delete({
    where: { id, familyId }, select: mediaFields,
  }).catch(handleMissingMember);
  await removeMedia(storage, [keys.imageKey, keys.thumbnailKey]);
}

export async function openMemberMedia(
  database: PrismaClient, storage: LocalStorage, familyId: string, id: string, variant: "image" | "thumbnail",
) {
  const keys = await getMemberMediaKeys(database, familyId, id);
  return openStoredMedia(storage, variant === "image" ? keys.imageKey : keys.thumbnailKey);
}
