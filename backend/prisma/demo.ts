import * as argon2 from "argon2";
import type { PrismaClient } from "../src/generated/prisma/client.ts";

export async function seedDemo(database: PrismaClient, familyId: string, email: string, password: string) {
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });

  await database.$transaction(async (transaction) => {
    await transaction.family.createMany({
      data: { id: familyId, name: "StoryKeeper Demo Family" },
      skipDuplicates: true,
    });

    await transaction.admin.createMany({ data: { email, familyId, passwordHash }, skipDuplicates: true });
    const admin = await transaction.admin.findUniqueOrThrow({
      where: { email },
      select: { familyId: true },
    });
    if (admin.familyId !== familyId) {
      throw new Error("Demo email belongs to another family.");
    }

    await transaction.slideshowSettings.createMany({ data: { familyId }, skipDuplicates: true });
    await transaction.category.createMany({
      data: ["Family", "Holidays"].map((name) => ({
        familyId,
        name,
        normalizedName: name.toLowerCase(),
      })),
      skipDuplicates: true,
    });
  });
}
