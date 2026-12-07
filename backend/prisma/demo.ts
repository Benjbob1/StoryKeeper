import * as argon2 from "argon2";
import type { PrismaClient } from "../src/generated/prisma/client.ts";

export class DemoPasswordError extends Error {
  constructor() {
    super("A new demo admin password must contain at least 15 characters and cannot be all whitespace.");
  }
}

export async function seedDemo(database: PrismaClient, familyId: string, email: string, password: string) {
  await database.$transaction(async (transaction) => {
    await transaction.family.createMany({
      data: { id: familyId, name: "StoryKeeper Demo Family" },
      skipDuplicates: true,
    });

    let admin = await transaction.admin.findUnique({ where: { email }, select: { familyId: true } });
    if (!admin) {
      if ([...password].length < 15 || !password.trim()) throw new DemoPasswordError();
      const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
      await transaction.admin.createMany({ data: { email, familyId, passwordHash }, skipDuplicates: true });
      admin = await transaction.admin.findUniqueOrThrow({ where: { email }, select: { familyId: true } });
    }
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
