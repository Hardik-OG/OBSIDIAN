import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { obsidianPrisma?: PrismaClient };

export const prisma =
  globalForPrisma.obsidianPrisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.obsidianPrisma = prisma;
}
