// @vitest-environment node
// Regression/security tests: Story 38 does not change the Firestore rules.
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

describe.skipIf(!emulatorHost)("UNITICKET3-38 - Firestore Rules (regression)", () => {
  let testEnv;
  const rules = readFileSync(
    new URL("../../../firestore.rules", import.meta.url),
    "utf8"
  );

  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: "demo-uniticket38",
      firestore: {
        host: "127.0.0.1",
        port: 8080,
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
        db.doc("users/professor").set({
          role: "PROFESSOR",
          department: db.doc("departments/demacs"),
        }),
        db.doc("users/otherProfessor").set({
          role: "PROFESSOR",
          department: db.doc("departments/demacs"),
        }),
        db.doc("classrooms/aula1").set({
          name: "Aula 1",
          department: db.doc("departments/demacs"),
        }),
        db.doc("classrooms/aula2").set({
          name: "Aula 2",
          department: db.doc("departments/dispes"),
        }),
        db.doc("bookingRequest/ownPending").set({
          classroom: db.doc("classrooms/aula1"),
          department: db.doc("departments/demacs"),
          professor: db.doc("users/professor"),
          professorName: "Prof. Rossi",
          date: "2026-12-10",
          status: "PENDING",
        }),
        db.doc("bookingRequest/ownRejected").set({
          classroom: db.doc("classrooms/aula1"),
          department: db.doc("departments/demacs"),
          professor: db.doc("users/professor"),
          professorName: "Prof. Verdi",
          date: "2026-12-12",
          status: "REJECTED",
          rejectionReason: "Manutenzione",
        }),
        db.doc("bookingRequest/otherPending").set({
          classroom: db.doc("classrooms/aula2"),
          department: db.doc("departments/dispes"),
          professor: db.doc("users/professor"),
          professorName: "Prof. Bianchi",
          date: "2026-12-11",
          status: "PENDING",
        }),
      ]);
    });
  });

  afterAll(async () => {
    await testEnv?.cleanup();
  });

  it("allows an admin to read pending and rejected requests in their department", async () => {
    const db = testEnv.authenticatedContext("adminDemacs").firestore();
    await assertSucceeds(db.doc("bookingRequest/ownPending").get());
    await assertSucceeds(db.doc("bookingRequest/ownRejected").get());
  });

  it("allows department-scoped list queries for the admin", async () => {
    const db = testEnv.authenticatedContext("adminDemacs").firestore();
    await assertSucceeds(
      db.collection("bookingRequest")
        .where("department", "==", db.doc("departments/demacs"))
        .where("status", "==", "PENDING")
        .get()
    );
  });

  it("denies cross-department access to non-public requests", async () => {
    const db = testEnv.authenticatedContext("adminDemacs").firestore();
    await assertFails(db.doc("bookingRequest/otherPending").get());
    const otherAdmin = testEnv.authenticatedContext("adminDispes").firestore();
    await assertFails(otherAdmin.doc("bookingRequest/ownRejected").get());
  });

  it("denies unauthenticated access to non-public requests", async () => {
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(db.doc("bookingRequest/ownPending").get());
    await assertFails(db.doc("bookingRequest/ownRejected").get());
  });

  it("denies a professor access to another professor's non-public request", async () => {
    const db = testEnv.authenticatedContext("otherProfessor").firestore();
    await assertFails(db.doc("bookingRequest/ownPending").get());
  });
});
