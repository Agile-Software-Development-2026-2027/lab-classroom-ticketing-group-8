// @vitest-environment node
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;

if (process.env.REQUIRE_FIRESTORE_RULES === "1" && !emulatorHost) {
  throw new Error("Firebase Emulator non avviato.");
}

describe.skipIf(!emulatorHost)(
  "Bulk Classroom Cancellation - Firestore Rules",
  () => {
    let testEnv;

    const rules = readFileSync(
      new URL("../../../firestore.rules", import.meta.url),
      "utf8"
    );

    beforeAll(async () => {
      const [host, port] = emulatorHost.split(":");
      testEnv = await initializeTestEnvironment({
        projectId: "demo-bulk-cancel",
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

        await Promise.all([
          db.doc("departments/demacs").set({ name: "DeMaCS" }),
          db.doc("departments/dispes").set({ name: "DiSPeS" }),
          db.doc("users/adminDemacs").set({
            role: "ADMIN",
            department: db.doc("departments/demacs"),
          }),
          db.doc("users/adminDispes").set({
            role: "ADMIN",
            department: db.doc("departments/dispes"),
          }),
          db.doc("users/prof1").set({
            role: "PROFESSOR",
            department: db.doc("departments/demacs"),
          }),
          db.doc("classrooms/cf3").set({
            name: "CF3",
            department: db.doc("departments/demacs"),
          }),
          db.doc("bookingRequest/cf3Pending").set({
            classroom: db.doc("classrooms/cf3"),
            department: db.doc("departments/demacs"),
            professor: db.doc("users/prof1"),
            professorName: "Prof. Uno",
            date: "2027-01-12",
            startsAt: new Date("2027-01-12T09:00:00Z"),
            endsAt: new Date("2027-01-12T11:00:00Z"),
            status: "PENDING",
          }),
          db.doc("bookingRequest/cf3Approved").set({
            classroom: db.doc("classrooms/cf3"),
            department: db.doc("departments/demacs"),
            professor: db.doc("users/prof1"),
            professorName: "Prof. Uno",
            date: "2027-01-13",
            startsAt: new Date("2027-01-13T09:00:00Z"),
            endsAt: new Date("2027-01-13T11:00:00Z"),
            status: "APPROVED",
          }),
          db.doc("bookingRequest/cf3Rejected").set({
            classroom: db.doc("classrooms/cf3"),
            department: db.doc("departments/demacs"),
            professor: db.doc("users/prof1"),
            professorName: "Prof. Uno",
            date: "2027-01-14",
            startsAt: new Date("2027-01-14T09:00:00Z"),
            endsAt: new Date("2027-01-14T11:00:00Z"),
            status: "REJECTED",
            rejectionReason: "Già rifiutata",
          }),
        ]);
      });
    });

    afterAll(async () => {
      await testEnv?.cleanup();
    });

    it("consente all'admin del dipartimento di annullare prenotazioni PENDING e APPROVED", async () => {
      const db = testEnv.authenticatedContext("adminDemacs").firestore();

      await assertSucceeds(
        db.doc("bookingRequest/cf3Pending").update({
          status: "CANCELLED",
          cancellationReason: "Aula CF3 inagibile",
        })
      );

      await assertSucceeds(
        db.doc("bookingRequest/cf3Approved").update({
          status: "CANCELLED",
        })
      );
    });

    it("impedisce l'annullamento a admin di altri dipartimenti, docenti, anonimi e su prenotazioni REJECTED", async () => {
      const otherAdmin = testEnv.authenticatedContext("adminDispes").firestore();
      const professor = testEnv.authenticatedContext("prof1").firestore();
      const anon = testEnv.unauthenticatedContext().firestore();
      const adminDemacs = testEnv.authenticatedContext("adminDemacs").firestore();

      await assertFails(
        otherAdmin.doc("bookingRequest/cf3Approved").update({ status: "CANCELLED" })
      );
      await assertFails(
        professor.doc("bookingRequest/cf3Approved").update({ status: "CANCELLED" })
      );
      await assertFails(
        anon.doc("bookingRequest/cf3Approved").update({ status: "CANCELLED" })
      );
      await assertFails(
        adminDemacs.doc("bookingRequest/cf3Rejected").update({
          status: "CANCELLED",
          cancellationReason: "Non valida",
        })
      );
    });
  }
);
