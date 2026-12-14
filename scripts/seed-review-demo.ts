/**
 * Seeds demo drivers + live rides so the Google Play review account always
 * finds bookable rides.
 *
 * Why this exists: the search screen shows an endless spinner when the API
 * returns zero rides (the empty state is still a TODO in the app). A reviewer
 * opening the app to an empty market would see a hung screen. Seeding rides is
 * a server-side/DB-only fix, so no new AAB is required.
 *
 * Usage (from backend/):
 *   bun --env-file=.env run scripts/seed-review-demo.ts          # insert/refresh
 *   bun --env-file=.env run scripts/seed-review-demo.ts --clean  # remove everything
 *
 * Rides are created with ids prefixed `demo-` and users with `*.demo@dropu.app`
 * so they can be removed cleanly at any time.
 */
import { SQL } from "bun";

const sql = new SQL(process.env.DIRECT_URL ?? process.env.DATABASE_URL!);

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAYS_AHEAD = 14;

/** ISO timestamp for an IST wall-clock time `dayOffset` days from today. */
function istIso(dayOffset: number, hour: number, minute = 0): string {
  const nowIst = new Date(Date.now() + IST_OFFSET_MS);
  const utcMidnightIst = Date.UTC(
    nowIst.getUTCFullYear(),
    nowIst.getUTCMonth(),
    nowIst.getUTCDate() + dayOffset,
    hour,
    minute
  );
  return new Date(utcMidnightIst - IST_OFFSET_MS).toISOString();
}

/** "Mon, 15 Dec" – same format the app uses for pickupDate/dropoffDate. */
function istLabel(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    timeZone: "Asia/Kolkata",
  });
}

type Driver = {
  phone: string;
  fullName: string;
  email: string;
  vehicleModel: string;
  vehicleColor: string;
  vehicleNumber: string;
  bio: string;
};

const drivers: Driver[] = [
  {
    phone: "+919810000001",
    fullName: "Rohit Sharma",
    email: "rohit.demo@dropu.app",
    vehicleModel: "Maruti Swift",
    vehicleColor: "White",
    vehicleNumber: "DL 3C AB 1234",
    bio: "Daily city commuter. Quiet AC rides, music on request.",
  },  {
    phone: "+919810000002",
    fullName: "Ankit Verma",
    email: "ankit.demo@dropu.app",
    vehicleModel: "Hyundai Creta",
    vehicleColor: "Silver",
    vehicleNumber: "UP 16 CD 5678",
    bio: "Noida to Delhi regular. Sanitised car, phone charger available.",
  },
  {
    phone: "+919810000003",
    fullName: "Priya Nair",
    email: "priya.demo@dropu.app",
    vehicleModel: "Honda City",
    vehicleColor: "Grey",
    vehicleNumber: "DL 8C EF 9012",
    bio: "Campus rides and airport drops. Punctual and friendly.",
  },
  {
    phone: "+919810000004",
    fullName: "Imran Khan",
    email: "imran.demo@dropu.app",
    vehicleModel: "Toyota Innova",
    vehicleColor: "White",
    vehicleNumber: "HR 26 GH 3456",
    bio: "Outstation specialist. 7-seater, luggage friendly.",
  },
];

/**
 * Google Play review accounts. Their OTP is fixed to 123456 in
 * src/routes/otp.ts; the rows below make phone lookups, ride ownership and
 * booking requests work exactly like a real account.
 */
const reviewAccounts = [
  {
    phone: "+919999999999",
    fullName: "Google Reviewer",
    email: "google-review@dropu.app",
    role: "customer",
    vehicleModel: null as string | null,
    vehicleColor: null as string | null,
    vehicleNumber: null as string | null,
    bio: "Test passenger account used for Google Play review.",
  },
  {
    phone: "+919999999998",
    fullName: "Google Reviewer Driver",
    email: "google-review-driver@dropu.app",
    role: "driver",
    vehicleModel: "Maruti Swift",
    vehicleColor: "White",
    vehicleNumber: "DL 3C RV 0001",
    bio: "Test driver account used for Google Play review.",
  },
];

async function clean() {
  const rides = await sql`delete from rides where id like 'demo-%' returning id`;
  const users = await sql`delete from users where email like '%.demo@dropu.app' returning phone`;
  console.log(`Removed ${rides.count} demo rides and ${users.count} demo drivers.`);
}

async function seed() {
  for (const d of drivers) {
    await sql`
      insert into users (phone, "fullName", email, "dateOfBirth", "avatarUrl", bio,
                         "vehicleModel", "vehicleColor", "vehicleNumber", role,
                         "createdAt", "lateCancellationCount")
      values (${d.phone}, ${d.fullName}, ${d.email}, '1994-06-15', null, ${d.bio},
              ${d.vehicleModel}, ${d.vehicleColor}, ${d.vehicleNumber}, 'driver',
              ${new Date().toISOString()}, 0)
      on conflict (phone) do update set
        "fullName" = excluded."fullName",
        email = excluded.email,
        "vehicleModel" = excluded."vehicleModel",
        "vehicleColor" = excluded."vehicleColor",
        "vehicleNumber" = excluded."vehicleNumber",
        role = 'driver'
    `;
  }

  let inserted = 0;

  for (let day = 0; day < DAYS_AHEAD; day++) {
    // Intercity: long availability windows so a search at any hour of the day
    // (or a couple of hours past midnight) still finds a driver.
    const intercity = [
      { driver: drivers[0]!, hour: 5, hours: 20, price: 180, cars: ["Mini"], from: "Hauz Khas, Delhi" },
      { driver: drivers[1]!, hour: 8, hours: 17, price: 240, cars: ["Sedan"], from: "Sector 62, Noida" },
      { driver: drivers[2]!, hour: 12, hours: 14, price: 320, cars: ["SUV", "Sedan"], from: "Indiranagar, Bengaluru" },
    ];

    for (const [i, r] of intercity.entries()) {
      const date = istIso(day, r.hour);
      const dropoff = new Date(new Date(date).getTime() + r.hours * 3600 * 1000).toISOString();
      await sql`
        insert into rides (id, "driverPhone", "driverName", category, "tripType", cars, hours,
                           date, "pricePerHour", "pickupDate", "dropoffDate", "fromLocation",
                           "createdAt", "carNumber", "alwaysAvailable")
        values (${`demo-ic-${day}-${i}`}, ${r.driver.phone}, ${r.driver.fullName}, 'Intercity', 'Oneway',
                ${JSON.stringify(r.cars)}, ${r.hours}, ${date}, ${r.price}, ${istLabel(date)},
                ${istLabel(dropoff)}, ${r.from}, ${new Date().toISOString()},
                ${r.driver.vehicleNumber}, false)
        on conflict (id) do update set
          date = excluded.date, hours = excluded.hours, "pricePerHour" = excluded."pricePerHour"
      `;
      inserted++;
    }

    // Outstation One-way
    const onewayDate = istIso(day, 7);
    const onewayDrop = new Date(new Date(onewayDate).getTime() + 6 * 3600 * 1000).toISOString();
    await sql`
      insert into rides (id, "driverPhone", "driverName", category, "tripType", cars, hours,
                         date, "pricePerHour", "pickupDate", "dropoffDate", "fromLocation",
                         "createdAt", "carNumber", "alwaysAvailable")
      values (${`demo-os-one-${day}`}, ${drivers[3]!.phone}, ${drivers[3]!.fullName}, 'Outstation', 'Oneway',
              ${JSON.stringify(["SUV"])}, 6, ${onewayDate}, 16, ${istLabel(onewayDate)},
              ${istLabel(onewayDrop)}, 'Delhi', ${new Date().toISOString()},
              ${drivers[3]!.vehicleNumber}, false)
      on conflict (id) do update set
        date = excluded.date, hours = excluded.hours, "pricePerHour" = excluded."pricePerHour"
    `;
    inserted++;

    // Outstation Round-trip (2 day trip)
    const rtDate = istIso(day, 6);
    const rtDrop = istIso(day + 2, 20);
    await sql`
      insert into rides (id, "driverPhone", "driverName", category, "tripType", cars, hours,
                         date, "pricePerHour", "pickupDate", "dropoffDate", "fromLocation",
                         "createdAt", "carNumber", "alwaysAvailable")
      values (${`demo-os-rt-${day}`}, ${drivers[0]!.phone}, ${drivers[0]!.fullName}, 'Outstation', 'Roundtrip',
              ${JSON.stringify(["Sedan"])}, 16, ${rtDate}, 14, ${istLabel(rtDate)},
              ${istLabel(rtDrop)}, 'Delhi', ${new Date().toISOString()},
              ${drivers[0]!.vehicleNumber}, false)
      on conflict (id) do update set
        date = excluded.date, hours = excluded.hours, "pricePerHour" = excluded."pricePerHour"
    `;
    inserted++;
  }

  for (const account of reviewAccounts) {
    await sql`
      insert into users (phone, "fullName", email, "dateOfBirth", "avatarUrl", bio,
                         "vehicleModel", "vehicleColor", "vehicleNumber", role,
                         "createdAt", "lateCancellationCount")
      values (${account.phone}, ${account.fullName}, ${account.email}, null, null, ${account.bio},
              ${account.vehicleModel}, ${account.vehicleColor}, ${account.vehicleNumber}, ${account.role},
              ${new Date().toISOString()}, 0)
      on conflict (phone) do update set
        "fullName" = excluded."fullName",
        email = excluded.email,
        role = excluded.role,
        "vehicleModel" = excluded."vehicleModel",
        "vehicleColor" = excluded."vehicleColor",
        "vehicleNumber" = excluded."vehicleNumber"
    `;
  }

  // Rides owned by the review driver account, so the passenger review account
  // can book one of "their own" rides and the same reviewer can switch to the
  // driver account to accept it.
  for (let day = 0; day < DAYS_AHEAD; day++) {
    const date = istIso(day, 6);
    const dropoff = new Date(new Date(date).getTime() + 20 * 3600 * 1000).toISOString();
    await sql`
      insert into rides (id, "driverPhone", "driverName", category, "tripType", cars, hours,
                         date, "pricePerHour", "pickupDate", "dropoffDate", "fromLocation",
                         "createdAt", "carNumber", "alwaysAvailable")
      values (${`demo-review-${day}`}, '+919999999998', 'Google Reviewer Driver', 'Intercity', 'Oneway',
              ${JSON.stringify(["Sedan"])}, 20, ${date}, 220, ${istLabel(date)},
              ${istLabel(dropoff)}, 'Connaught Place, Delhi', ${new Date().toISOString()},
              'DL 3C RV 0001', false)
      on conflict (id) do update set
        date = excluded.date, hours = excluded.hours, "pricePerHour" = excluded."pricePerHour"
    `;
    inserted++;
  }

  console.log(`Seeded ${drivers.length} drivers and ${inserted} live rides across ${DAYS_AHEAD} days.`);
}

if (process.argv.includes("--clean")) {
  await clean();
} else {
  await seed();
}

await sql.close();
