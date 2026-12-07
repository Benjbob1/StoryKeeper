import { Prisma } from "../../generated/prisma/client.ts";
import type { PrismaClient } from "../../generated/prisma/client.ts";
import { HttpError } from "../../middleware/errors.ts";

const categoryFields = { id: true, name: true } as const;

export function missingCategory() {
  return new HttpError(404, "NOT_FOUND", "Category not found.");
}

function categoryData(name: string) {
  const normalizedName = name.normalize("NFKC").toLowerCase();
  if (!normalizedName.trim() || [...normalizedName].length > 160) {
    throw new HttpError(400, "INVALID_INPUT", "Invalid category name.");
  }
  return { name, normalizedName };
}

function handleWriteError(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") throw new HttpError(409, "CATEGORY_CONFLICT", "Category name already exists.");
    if (error.code === "P2025") throw missingCategory();
  }
  throw error;
}

export function listCategories(database: PrismaClient, familyId: string) {
  return database.category.findMany({
    where: { familyId },
    select: categoryFields,
    orderBy: [{ normalizedName: "asc" }, { id: "asc" }],
  });
}

export async function getCategory(database: PrismaClient, familyId: string, id: string) {
  const category = await database.category.findUnique({ where: { id, familyId }, select: categoryFields });
  if (!category) throw missingCategory();
  return category;
}

export async function createCategory(database: PrismaClient, familyId: string, name: string) {
  return database.category.create({
    data: { familyId, ...categoryData(name) }, select: categoryFields,
  }).catch(handleWriteError);
}

export async function renameCategory(database: PrismaClient, familyId: string, id: string, name: string) {
  return database.category.update({
    where: { id, familyId }, data: categoryData(name), select: categoryFields,
  }).catch(handleWriteError);
}

export async function deleteCategory(database: PrismaClient, familyId: string, id: string) {
  // The foreign key clears photo category IDs as part of this statement.
  await database.category.delete({ where: { id, familyId }, select: { id: true } }).catch(handleWriteError);
}

export async function lockCategory(database: Prisma.TransactionClient, familyId: string, id: string) {
  // Keep the validated category available until the photo write commits.
  const [category] = await database.$queryRaw<{ id: string }[]>`
    SELECT id FROM categories WHERE id = ${id}::uuid AND family_id = ${familyId}::uuid FOR KEY SHARE
  `;
  if (!category) throw missingCategory();
}
