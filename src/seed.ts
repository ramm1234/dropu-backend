import { prisma } from "./lib/prisma";

export async function seedDatabase() {
  console.log("🌱 Database is clean for production. No dummy records to seed.");
}

if (import.meta.main || process.argv[1]?.endsWith("seed.ts")) {
  seedDatabase()
    .catch((e) => {
      console.error("❌ Seeding failed:", e);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}

