// @vitest-environment node
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import { doc, setDoc, Timestamp } from "firebase/firestore";

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;

if (process.env.REQUIRE_FIRESTORE_RULES === "1" && !emulatorHost) {
  throw new Error("Firebase Emulator non avviato.");
}

describe.skipIf(!emulatorHost)("UNITICKET3-49 - Firestore Rules", () => {
  let testEnv;
  const [host, port] = emulatorHost
    ? emulatorHost.split(":")
    : ["127.0.0.1", "8080"];

  const rules = readFileSync(
    new URL("../../../firestore.rules", import.meta.url),
    "utf8"
  );

  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: "demo-uniticket49",
      firestore: {
        host,
        port: Number(port),
        rules,
      },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();

    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      const deptRef = doc(db, "departments", "demacs");
      const aulaRef = doc(db, "classrooms", "aula1");
      const prof1Ref = doc(db, "users", "prof1");
      const prof2Ref = doc(db, "users", "prof2");

      await Promise.all([
        setDoc(deptRef, { name: "DeMaCS" }),
        setDoc(prof1Ref, { role: "PROFESSOR", department: deptRef }),
        setDoc(prof2Ref, { role: "PROFESSOR", department: deptRef }),
        setDoc(aulaRef, { name: "Aula 1", department: deptRef }),
      ]);
    });
  });

  afterAll(async () => {
    await testEnv?.cleanup();
  });

  function buildBookingPayload(db, overrides = {}) {
    return {
      classroom: doc(db, "classrooms", "aula1"),
      department: doc(db, "departments", "demacs"),
      professor: doc(db, "users", "prof1"),
      professorName: "Prof. Rossi",
      date: "2027-01-12",
      startsAt: Timestamp.fromDate(new Date("2027-01-12T09:00:00Z")),
      endsAt: Timestamp.fromDate(new Date("2027-01-12T10:00:00Z")),
      status: "PENDING",
      ...overrides,
    };
  }

  it("consente al professore di creare una richiesta PENDING", async () => {
    const profDb = testEnv.authenticatedContext("prof1").firestore();
    await assertSucceeds(
      setDoc(
        doc(profDb, "bookingRequest", "recurring-pending"),
        buildBookingPayload(profDb, { status: "PENDING" })
      )
    );
  });

  it("consente al professore di creare una richiesta REJECTED con motivazione di rifiuto automatico", async () => {
    const profDb = testEnv.authenticatedContext("prof1").firestore();
    await assertSucceeds(
      setDoc(
        doc(profDb, "bookingRequest", "recurring-rejected"),
        buildBookingPayload(profDb, {
          status: "REJECTED",
          rejectionReason:
            "Richiesta rifiutata automaticamente: l'aula è già prenotata il 2027-01-12 nella fascia oraria 10:00-11:00.",
        })
      )
    );
  });

  it("impedisce al professore di creare una richiesta REJECTED con motivazione arbitraria", async () => {
    const profDb = testEnv.authenticatedContext("prof1").firestore();
    await assertFails(
      setDoc(
        doc(profDb, "bookingRequest", "arbitrary-rejected"),
        buildBookingPayload(profDb, {
          status: "REJECTED",
          rejectionReason: "Motivazione inventata",
        })
      )
    );
  });

  it("impedisce al professore di creare una richiesta REJECTED con motivazione vuota", async () => {
    const profDb = testEnv.authenticatedContext("prof1").firestore();
    await assertFails(
      setDoc(
        doc(profDb, "bookingRequest", "empty-rejected"),
        buildBookingPayload(profDb, {
          status: "REJECTED",
          rejectionReason: "",
        })
      )
    );
  });

  it("impedisce al professore di creare una richiesta REJECTED per un altro professore", async () => {
    const profDb = testEnv.authenticatedContext("prof1").firestore();
    await assertFails(
      setDoc(
        doc(profDb, "bookingRequest", "other-prof-rejected"),
        buildBookingPayload(profDb, {
          professor: doc(profDb, "users", "prof2"),
          status: "REJECTED",
          rejectionReason:
            "Richiesta rifiutata automaticamente: l'aula è già prenotata il 2027-01-12 nella fascia oraria 10:00-11:00.",
        })
      )
    );
  });
});
