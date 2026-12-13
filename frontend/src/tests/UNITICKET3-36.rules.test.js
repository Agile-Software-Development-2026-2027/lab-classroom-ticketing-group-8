// @vitest-environment node
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import { doc, setDoc, Timestamp, updateDoc } from "firebase/firestore";

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;

if (process.env.REQUIRE_FIRESTORE_RULES === "1" && !emulatorHost) {
  throw new Error("Firebase Emulator non avviato.");
}

describe.skipIf(!emulatorHost)("UNITICKET3-36 - Firestore Rules (Spostamento)", () => {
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
      projectId: "demo-uniticket36",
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
      const aula1Ref = doc(db, "classrooms", "aula1");
      const aula2Ref = doc(db, "classrooms", "aula2");
      const prof1Ref = doc(db, "users", "prof1");
      const prof2Ref = doc(db, "users", "prof2");

      const futureDate = "2099-12-01";
      const futureStart = Timestamp.fromDate(new Date("2099-12-01T09:00:00Z"));
      const futureEnd = Timestamp.fromDate(new Date("2099-12-01T11:00:00Z"));

      const pastDate = "2020-01-01";
      const pastStart = Timestamp.fromDate(new Date("2020-01-01T09:00:00Z"));
      const pastEnd = Timestamp.fromDate(new Date("2020-01-01T11:00:00Z"));

      await Promise.all([
        setDoc(deptRef, { name: "DeMaCS" }),
        setDoc(prof1Ref, { role: "PROFESSOR", department: deptRef }),
        setDoc(prof2Ref, { role: "PROFESSOR", department: deptRef }),
        setDoc(aula1Ref, { name: "Aula 1", department: deptRef }),
        setDoc(aula2Ref, { name: "Aula 2", department: deptRef }),

        setDoc(doc(db, "bookingRequest", "prof1_future_approved"), {
          classroom: aula1Ref,
          department: deptRef,
          professor: prof1Ref,
          professorName: "Prof. Uno",
          date: futureDate,
          startsAt: futureStart,
          endsAt: futureEnd,
          status: "APPROVED",
        }),

        setDoc(doc(db, "bookingRequest", "prof1_future_pending"), {
          classroom: aula1Ref,
          department: deptRef,
          professor: prof1Ref,
          professorName: "Prof. Uno",
          date: futureDate,
          startsAt: futureStart,
          endsAt: futureEnd,
          status: "PENDING",
        }),

        setDoc(doc(db, "bookingRequest", "prof1_future_rejected"), {
          classroom: aula1Ref,
          department: deptRef,
          professor: prof1Ref,
          professorName: "Prof. Uno",
          date: futureDate,
          startsAt: futureStart,
          endsAt: futureEnd,
          status: "REJECTED",
          rejectionReason: "Aula occupata",
        }),

        setDoc(doc(db, "bookingRequest", "prof1_past_approved"), {
          classroom: aula1Ref,
          department: deptRef,
          professor: prof1Ref,
          professorName: "Prof. Uno",
          date: pastDate,
          startsAt: pastStart,
          endsAt: pastEnd,
          status: "APPROVED",
        }),
      ]);
    });
  });

  afterAll(async () => {
    await testEnv?.cleanup();
  });

  it("consente al professore proprietario di spostare una prenotazione APPROVED futura riportandola a PENDING", async () => {
    const profDb = testEnv.authenticatedContext("prof1").firestore();
    await assertSucceeds(
      updateDoc(doc(profDb, "bookingRequest", "prof1_future_approved"), {
        date: "2099-12-08",
        startsAt: Timestamp.fromDate(new Date("2099-12-08T13:00:00Z")),
        endsAt: Timestamp.fromDate(new Date("2099-12-08T15:00:00Z")),
        status: "PENDING",
      })
    );
  });

  it("impedisce a un altro professore di spostare la prenotazione", async () => {
    const prof2Db = testEnv.authenticatedContext("prof2").firestore();
    await assertFails(
      updateDoc(doc(prof2Db, "bookingRequest", "prof1_future_approved"), {
        date: "2099-12-08",
        startsAt: Timestamp.fromDate(new Date("2099-12-08T13:00:00Z")),
        endsAt: Timestamp.fromDate(new Date("2099-12-08T15:00:00Z")),
        status: "PENDING",
      })
    );
  });

  it("impedisce di spostare prenotazioni in stato PENDING, REJECTED o passate", async () => {
    const profDb = testEnv.authenticatedContext("prof1").firestore();
    const payload = {
      date: "2099-12-08",
      startsAt: Timestamp.fromDate(new Date("2099-12-08T13:00:00Z")),
      endsAt: Timestamp.fromDate(new Date("2099-12-08T15:00:00Z")),
      status: "PENDING",
    };

    await assertFails(
      updateDoc(doc(profDb, "bookingRequest", "prof1_future_pending"), payload)
    );
    await assertFails(
      updateDoc(doc(profDb, "bookingRequest", "prof1_future_rejected"), payload)
    );
    await assertFails(
      updateDoc(doc(profDb, "bookingRequest", "prof1_past_approved"), payload)
    );
  });

  it("impedisce di mantenere status APPROVED durante lo spostamento", async () => {
    const profDb = testEnv.authenticatedContext("prof1").firestore();
    await assertFails(
      updateDoc(doc(profDb, "bookingRequest", "prof1_future_approved"), {
        date: "2099-12-08",
        startsAt: Timestamp.fromDate(new Date("2099-12-08T13:00:00Z")),
        endsAt: Timestamp.fromDate(new Date("2099-12-08T15:00:00Z")),
        status: "APPROVED",
      })
    );
  });

  it("impedisce lo spostamento su orari fuori fascia di Ateneo (08:30-19:30)", async () => {
    const profDb = testEnv.authenticatedContext("prof1").firestore();
    await assertFails(
      updateDoc(doc(profDb, "bookingRequest", "prof1_future_approved"), {
        date: "2099-12-08",
        startsAt: Timestamp.fromDate(new Date("2099-12-08T06:00:00Z")),
        endsAt: Timestamp.fromDate(new Date("2099-12-08T08:00:00Z")),
        status: "PENDING",
      })
    );
  });

  it("impedisce al professore di cambiare aula o dipartimento durante lo spostamento", async () => {
    const profDb = testEnv.authenticatedContext("prof1").firestore();
    await assertFails(
      updateDoc(doc(profDb, "bookingRequest", "prof1_future_approved"), {
        classroom: doc(profDb, "classrooms", "aula2"),
        date: "2099-12-08",
        startsAt: Timestamp.fromDate(new Date("2099-12-08T13:00:00Z")),
        endsAt: Timestamp.fromDate(new Date("2099-12-08T15:00:00Z")),
        status: "PENDING",
      })
    );
  });
});
