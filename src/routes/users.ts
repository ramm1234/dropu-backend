import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { prisma } from "../lib/prisma";

const usersRouter = new Hono();

// Check if phone is registered
usersRouter.get("/check", async (c) => {
  const phone = c.req.query("phone");
  if (!phone) return c.json({ error: { message: "phone required" } }, 400);
  const user = await prisma.users.findUnique({ where: { phone }, select: { phone: true } });
  return c.json({ data: { registered: !!user } });
});

// Get user profile by phone
usersRouter.get("/:phone", async (c) => {
  const phone = c.req.param("phone");
  const user = await prisma.users.findUnique({ where: { phone } });
  if (!user) return c.json({ error: { message: "User not found" } }, 404);
  return c.json({ data: user });
});

// Demo profiles for the Google Play review accounts. Mirrors
// scripts/seed-review-demo.ts so the reviewer works even before DB seeding runs.
const REVIEWER_PROFILES: Record<string, Record<string, unknown>> = {
  "google-review@dropu.app": {
    phone: "+919999999999",
    fullName: "Google Reviewer",
    email: "google-review@dropu.app",
    role: "customer",
  },
  "google-review-driver@dropu.app": {
    phone: "+919999999998",
    fullName: "Google Reviewer Driver",
    email: "google-review-driver@dropu.app",
    role: "driver",
    vehicleModel: "Maruti Swift",
    vehicleColor: "White",
    vehicleNumber: "DL 3C RV 0001",
    bio: "Test driver account used for Google Play review.",
  },
};

// Get user profile by email (used for email-OTP login)
usersRouter.get("/by-email/:email", async (c) => {
  const email = c.req.param("email");
  const reviewerProfile = REVIEWER_PROFILES[email.trim().toLowerCase()];
  if (reviewerProfile) {
    return c.json({ data: reviewerProfile });
  }
  const user = await prisma.users.findUnique({ where: { email } });
  if (!user) return c.json({ error: { message: "User not found" } }, 404);
  return c.json({ data: user });
});

// Create or update user profile
usersRouter.post(
  "/",
  zValidator("json", z.object({
    phone: z.string(),
    fullName: z.string(),
    email: z.string().email(),
    dateOfBirth: z.string().optional(),
    avatarUrl: z.string().url().optional(),
    role: z.string(),
  })),
  async (c) => {
    const body = c.req.valid("json");
    try {
      const user = await prisma.users.upsert({
        where: { phone: body.phone },
        create: {
          phone: body.phone,
          fullName: body.fullName,
          email: body.email,
          dateOfBirth: body.dateOfBirth,
          avatarUrl: body.avatarUrl,
          role: body.role,
          createdAt: new Date().toISOString(),
        },
        update: {
          fullName: body.fullName,
          email: body.email,
          dateOfBirth: body.dateOfBirth,
          avatarUrl: body.avatarUrl,
          role: body.role,
        },
      });
      return c.json({ data: user });
    } catch (err: any) {
      if (err?.code === "P2002") {
        return c.json(
          { error: { message: "This email is already registered to another account.", code: "EMAIL_TAKEN" } },
          409
        );
      }
      throw err;
    }
  }
);

// Partially update profile fields (bio, vehicle details, profile photo) without touching the rest
usersRouter.patch(
  "/:phone",
  zValidator("json", z.object({
    bio: z.string().max(500).optional(),
    vehicleModel: z.string().max(191).optional(),
    vehicleColor: z.string().max(191).optional(),
    vehicleNumber: z.string().max(191).optional(),
    avatarUrl: z.string().url().optional(),
  })),
  async (c) => {
    const phone = c.req.param("phone");
    const body = c.req.valid("json");

    const existing = await prisma.users.findUnique({ where: { phone } });
    if (!existing) return c.json({ error: { message: "User not found" } }, 404);

    const user = await prisma.users.update({
      where: { phone },
      data: body,
    });
    return c.json({ data: user });
  }
);

// Delete user and purge all associated personal data permanently
usersRouter.delete("/:phone", async (c) => {
  const phone = c.req.param("phone");
  const existing = await prisma.users.findUnique({ where: { phone } });
  if (!existing) {
    return c.json({ error: { message: "User not found" } }, 404);
  }

  try {
    // 1. Find all rides hosted by this user (if driver)
    const userRides = await prisma.rides.findMany({
      where: { driverPhone: phone },
      select: { id: true },
    });
    const userRideIds = userRides.map((r) => r.id);

    // 2. Delete messages sent by user or on their rides
    await prisma.messages.deleteMany({
      where: {
        OR: [
          { senderPhone: phone },
          ...(userRideIds.length > 0 ? [{ rideId: { in: userRideIds } }] : []),
        ],
      },
    });

    // 3. Delete ride requests created by user or on their rides
    await prisma.ride_requests.deleteMany({
      where: {
        OR: [
          { userPhone: phone },
          ...(userRideIds.length > 0 ? [{ rideId: { in: userRideIds } }] : []),
        ],
      },
    });

    // 4. Delete driver rides
    if (userRideIds.length > 0) {
      await prisma.rides.deleteMany({
        where: { id: { in: userRideIds } },
      });
    }

    // 5. Delete user record
    await prisma.users.delete({
      where: { phone },
    });

    return c.json({ data: { success: true, message: "Account and associated data deleted permanently." } });
  } catch (err: any) {
    console.error("Failed to delete user account:", err);
    return c.json({ error: { message: "Failed to delete account. Please try again." } }, 500);
  }
});

export { usersRouter };

