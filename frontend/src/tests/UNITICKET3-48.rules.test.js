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

describe.skipIf(!emulatorHost)("UNITICKET3-48 - Firestore Rules", () => {
  let testEnv;

  const rules = readFileSync(
    new URL("../../../firestore.rules", import.meta.url),
    "utf8"
  );

  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: "demo-uniticket48",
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
        db.doc("users/prof1").set({
          role: "PROFESSOR",
          department: db.doc("departments/demacs"),
        }),
        db.doc("users/prof2").set({
          role: "PROFESSOR",
          department: db.doc("departments/demacs"),
        }),

        db.doc("classrooms/aulaDemacs").set({
          name: "Aula Demacs",
          department: db.doc("departments/demacs"),
        }),
        db.doc("classrooms/aulaDispes").set({
          name: "Aula Dispes",
          department: db.doc("departments/dispes"),
        }),

        // Demacs pending booking request
        db.doc("bookingRequest/demacsPending").set({
          classroom: db.doc("classrooms/aulaDemacs"),
          department: db.doc("departments/demacs"),
          professor: db.doc("users/prof1"),
          professorName: "Prof. Uno",
          date: "2026-11-20",
          startsAt: new Date("2026-11-20T09:00:00Z"),
          endsAt: new Date("2026-11-20T11:00:00Z"),
          status: "PENDING",
        }),

        // Demacs already approved booking request
        db.doc("bookingRequest/demacsApproved").set({
          classroom: db.doc("classrooms/aulaDemacs"),
          department: db.doc("departments/demacs"),
          professor: db.doc("users/prof1"),
          professorName: "Prof. Uno",
          date: "2026-11-20",
          startsAt: new Date("2026-11-20T11:00:00Z"),
          endsAt: new Date("2026-11-20T13:00:00Z"),
          status: "APPROVED",
        }),

        // Demacs already rejected booking request
        db.doc("bookingRequest/demacsRejected").set({
          classroom: db.doc("classrooms/aulaDemacs"),
          department: db.doc("departments/demacs"),
          professor: db.doc("users/prof1"),
          professorName: "Prof. Uno",
          date: "2026-11-20",
          startsAt: new Date("2026-11-20T14:00:00Z"),
          endsAt: new Date("2026-11-20T16:00:00Z"),
          status: "REJECTED",
          rejectionReason: "Rifiuto manuale",
        }),

        // Dispes pending booking request
        db.doc("bookingRequest/dispesPending").set({
          classroom: db.doc("classrooms/aulaDispes"),
          department: db.doc("departments/dispes"),
          professor: db.doc("users/prof2"),
          professorName: "Prof. Due",
          date: "2026-11-20",
          startsAt: new Date("2026-11-20T09:00:00Z"),
          endsAt: new Date("2026-11-20T11:00:00Z"),
          status: "PENDING",
        }),
      ]);
    });
  });

  afterAll(async () => {
    await testEnv?.cleanup();
  });

  describe("Criterio 1, 2 & 3: Rifiuto con motivazione consentito all'admin", () => {
    it("consente all'amministratore del dipartimento di rifiutare una richiesta pendente con motivazione automatica", async () => {
      const db = testEnv.authenticatedContext("adminDemacs").firestore();
      await assertSucceeds(
        db.doc("bookingRequest/demacsPending").update({
          status: "REJECTED",
          rejectionReason: "Rifiutata automaticamente: aula già assegnata a un'altra prenotazione approvata.",
        })
      );
    });

    it("consente all'amministratore del dipartimento di rifiutare per scadenza", async () => {
      const db = testEnv.authenticatedContext("adminDemacs").firestore();
      await assertSucceeds(
        db.doc("bookingRequest/demacsPending").update({
          status: "REJECTED",
          rejectionReason: "Rifiutata automaticamente: termine massimo per l'approvazione scaduto.",
        })
      );
    });
  });

  describe("Criterio 4: Richieste già approvate o rifiutate rimangono immutate", () => {
    it("impedisce di rifiutare o modificare una richiesta già approvata", async () => {
      const db = testEnv.authenticatedContext("adminDemacs").firestore();
      await assertFails(
        db.doc("bookingRequest/demacsApproved").update({
          status: "REJECTED",
          rejectionReason: "Tentativo di sovrascrittura",
        })
      );
    });

    it("impedisce di modificare una richiesta già rifiutata", async () => {
      const db = testEnv.authenticatedContext("adminDemacs").firestore();
      await assertFails(
        db.doc("bookingRequest/demacsRejected").update({
          status: "REJECTED",
          rejectionReason: "Altra motivazione",
        })
      );
    });
  });

  describe("Isolamento e permessi di sicurezza", () => {
    it("impedisce all'amministratore di un altro dipartimento di rifiutare una richiesta di Demacs", async () => {
      const db = testEnv.authenticatedContext("adminDispes").firestore();
      await assertFails(
        db.doc("bookingRequest/demacsPending").update({
          status: "REJECTED",
          rejectionReason: "Tentativo non autorizzato",
        })
      );
    });

    it("impedisce a un docente di modificare lo stato di una richiesta pendente a REJECTED", async () => {
      const db = testEnv.authenticatedContext("prof1").firestore();
      await assertFails(
        db.doc("bookingRequest/demacsPending").update({
          status: "REJECTED",
          rejectionReason: "Tentativo da docente",
        })
      );
    });

    it("impedisce a un utente non autenticato di modificare lo stato di una richiesta", async () => {
      const db = testEnv.unauthenticatedContext().firestore();
      await assertFails(
        db.doc("bookingRequest/demacsPending").update({
          status: "REJECTED",
          rejectionReason: "Tentativo anonimo",
        })
      );
    });
  });
});
