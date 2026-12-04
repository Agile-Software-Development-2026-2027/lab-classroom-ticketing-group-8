// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import ProfessorBookingList from "../components/booking/ProfessorBookingList";
import BookingRequests from "../pages/BookingRequests";
import { AuthContext } from "../contexts/AuthContextValue";
import * as bookingService from "../services/bookingService";

const {
  mockDoc,
  mockGetDocs,
  mockGetDoc,
  mockQuery,
  mockWhere,
  mockCollection,
  mockRunTransaction,
  mockUpdateDoc,
  mockSendEmailService,
} = vi.hoisted(() => ({
  mockDoc: vi.fn(),
  mockGetDocs: vi.fn(),
  mockGetDoc: vi.fn(),
  mockQuery: vi.fn(),
  mockWhere: vi.fn(),
  mockCollection: vi.fn(),
  mockRunTransaction: vi.fn(),
  mockUpdateDoc: vi.fn(),
  mockSendEmailService: vi.fn(),
}));

vi.mock("firebase/firestore", () => ({
  collection: mockCollection,
  doc: mockDoc,
  getDoc: mockGetDoc,
  getDocs: mockGetDocs,
  query: mockQuery,
  where: mockWhere,
  serverTimestamp: vi.fn(() => ({ type: "serverTimestamp" })),
  runTransaction: mockRunTransaction,
  updateDoc: mockUpdateDoc,
  deleteDoc: vi.fn(),
  Timestamp: {
    fromDate: (date) => ({
      toDate: () => date,
      toMillis: () => date.getTime(),
    }),
  },
}));

vi.mock("../firebase/client", () => ({
  db: { test: "firestore" },
}));

vi.mock("../services/emailService", () => ({
  sendEmailService: mockSendEmailService,
}));

import {
  isBookingRequestExpired,
  rejectOverlappingPendingRequests,
  autoRejectExpiredBookingRequests,
  approveBookingRequest,
  getProfessorBookingRequests,
  AUTO_REJECT_REASON_CONFLICT,
  AUTO_REJECT_REASON_EXPIRED,
} from "../services/bookingService";

function makeTimestamp(dateStr, timeStr) {
  const dt = new Date(`${dateStr}T${timeStr}:00`);
  return {
    toDate: () => dt,
    toLocaleTimeString: () => timeStr,
  };
}

describe("UNITICKET3-48 - Auto-reject expired bookings & conflicting approvals", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("VITE_EMAILJS_ACCEPTANCE_SUBJECT", "Conferma prenotazione");
    vi.stubEnv("VITE_EMAILJS_REJECTION_SUBJECT", "Prenotazione rifiutata");
    mockDoc.mockImplementation((_db, coll, id) => ({
      id,
      path: `${coll}/${id}`,
    }));
    mockCollection.mockImplementation((_db, name) => ({ path: name }));
    mockWhere.mockImplementation((field, op, val) => ({ field, op, val }));
    mockQuery.mockImplementation((coll, ...clauses) => ({ coll, clauses }));
    mockUpdateDoc.mockResolvedValue();
    mockSendEmailService.mockResolvedValue();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  describe("Criterio 2 & 4: Verifica scadenza richieste (isBookingRequestExpired)", () => {
    const fixedNow = new Date("2026-11-20T10:00:00.000Z");

    it("identifica come scaduta una richiesta pendente se la data/ora di inizio è passata", () => {
      const expiredPendingBooking = {
        id: "req-expired",
        classroom: "aula-1",
        date: "2026-11-20",
        startTime: "09:00",
        startsAt: new Date("2026-11-20T09:00:00.000Z"),
        status: "PENDING",
      };

      expect(isBookingRequestExpired(expiredPendingBooking, { now: fixedNow })).toBe(true);
    });

    it("identifica come non scaduta una richiesta pendente con data/ora futura", () => {
      const futurePendingBooking = {
        id: "req-future",
        classroom: "aula-1",
        date: "2026-11-20",
        startTime: "11:00",
        startsAt: new Date("2026-11-20T11:00:00.000Z"),
        status: "PENDING",
      };

      expect(isBookingRequestExpired(futurePendingBooking, { now: fixedNow })).toBe(false);
    });

    it("supporta una scadenza configurata con anticipo (leadTimeHours / leadTimeMinutes)", () => {
      const booking = {
        id: "req-config",
        classroom: "aula-1",
        date: "2026-11-20",
        startTime: "11:00",
        startsAt: new Date("2026-11-20T11:00:00.000Z"),
        status: "PENDING",
      };

      // Alle 10:00, con lead time di 2 ore (scadenza alle 09:00), è già scaduta
      expect(
        isBookingRequestExpired(booking, { now: fixedNow, leadTimeHours: 2 })
      ).toBe(true);

      // Con lead time di 30 minuti (scadenza alle 10:30), non è ancora scaduta
      expect(
        isBookingRequestExpired(booking, { now: fixedNow, leadTimeMinutes: 30 })
      ).toBe(false);
    });

    it("supporta una data di scadenza esplicita configurata (expiresAt o config.expirationTime)", () => {
      const booking = {
        id: "req-explicit",
        classroom: "aula-1",
        date: "2026-11-25",
        startTime: "10:00",
        startsAt: new Date("2026-11-25T10:00:00.000Z"),
        expiresAt: new Date("2026-11-19T18:00:00.000Z"),
        status: "PENDING",
      };

      expect(isBookingRequestExpired(booking, { now: fixedNow })).toBe(true);

      const bookingWithConfig = {
        id: "req-custom",
        classroom: "aula-1",
        date: "2026-11-25",
        startTime: "10:00",
        startsAt: new Date("2026-11-25T10:00:00.000Z"),
        status: "PENDING",
      };
      expect(
        isBookingRequestExpired(bookingWithConfig, {
          now: fixedNow,
          expirationTime: new Date("2026-11-18T12:00:00.000Z"),
        })
      ).toBe(true);
    });

    it("CRITERIO 4: non scade MAI richieste già approvate o rifiutate (remain unchanged)", () => {
      const approvedPastBooking = {
        id: "req-app",
        classroom: "aula-1",
        date: "2026-11-10",
        startTime: "09:00",
        startsAt: new Date("2026-11-10T09:00:00.000Z"),
        status: "APPROVED",
      };

      const rejectedPastBooking = {
        id: "req-rej",
        classroom: "aula-1",
        date: "2026-11-10",
        startTime: "09:00",
        startsAt: new Date("2026-11-10T09:00:00.000Z"),
        status: "REJECTED",
      };

      expect(isBookingRequestExpired(approvedPastBooking, { now: fixedNow })).toBe(false);
      expect(isBookingRequestExpired(rejectedPastBooking, { now: fixedNow })).toBe(false);
    });
  });

  describe("Criterio 1, 3 & 4: Rifiuto automatico richieste sovrapposte (rejectOverlappingPendingRequests)", () => {
    const approvedBooking = {
      id: "req-approved",
      classroom: { id: "aula-1" },
      classroomName: "Aula Turing",
      date: "2026-11-20",
      startsAt: makeTimestamp("2026-11-20", "10:00"),
      endsAt: makeTimestamp("2026-11-20", "12:00"),
      startTime: "10:00",
      endTime: "12:00",
    };

    it("rifiuta automaticamente le richieste pendenti sovrapposte per la stessa aula", async () => {
      const pendingOverlapping = {
        id: "req-conflict-1",
        classroom: { id: "aula-1" },
        date: "2026-11-20",
        startsAt: makeTimestamp("2026-11-20", "11:00"),
        endsAt: makeTimestamp("2026-11-20", "13:00"),
        startTime: "11:00",
        endTime: "13:00",
        status: "PENDING",
        professor: { id: "prof-1" },
        professorName: "Prof. Rossi",
      };

      const pendingNonOverlapping = {
        id: "req-no-conflict",
        classroom: { id: "aula-1" },
        date: "2026-11-20",
        startsAt: makeTimestamp("2026-11-20", "14:00"),
        endsAt: makeTimestamp("2026-11-20", "16:00"),
        startTime: "14:00",
        endTime: "16:00",
        status: "PENDING",
        professor: { id: "prof-2" },
      };

      mockGetDocs.mockResolvedValue({
        docs: [
          { id: pendingOverlapping.id, data: () => pendingOverlapping },
          { id: pendingNonOverlapping.id, data: () => pendingNonOverlapping },
        ],
      });

      mockGetDoc.mockResolvedValue({
        exists: () => true,
        data: () => ({ contactEmail: "rossi@unical.it" }),
      });

      const rejected = await rejectOverlappingPendingRequests(approvedBooking);

      expect(rejected).toHaveLength(1);
      expect(rejected[0].id).toBe("req-conflict-1");
      expect(rejected[0].status).toBe("REJECTED");
      expect(rejected[0].rejectionReason).toBe(AUTO_REJECT_REASON_CONFLICT);

      // Il rifiuto automatico deve usare lo stesso contratto email del rifiuto manuale.
      expect(mockSendEmailService).toHaveBeenCalledExactlyOnceWith(
        "rossi@unical.it", "Prenotazione rifiutata", expect.any(String)
      );
      const [, , html] = mockSendEmailService.mock.calls[0];
      for (const value of ["Prof. Rossi", "Aula Turing", "2026-11-20", "RIFIUTATA"]) {
        expect(html).toContain(value);
      }

      expect(mockUpdateDoc).toHaveBeenCalledWith(
        expect.objectContaining({ id: "req-conflict-1" }),
        {
          status: "REJECTED",
          rejectionReason: AUTO_REJECT_REASON_CONFLICT,
        }
      );

      // Non deve toccare la richiesta non sovrapposta
      expect(mockUpdateDoc).not.toHaveBeenCalledWith(
        expect.objectContaining({ id: "req-no-conflict" }),
        expect.anything()
      );
    });

    it("CRITERIO 4: non modifica richieste per la stessa aula già approvate o rifiutate", async () => {
      const alreadyApproved = {
        id: "req-prev-approved",
        classroom: { id: "aula-1" },
        date: "2026-11-20",
        startsAt: makeTimestamp("2026-11-20", "10:30"),
        endsAt: makeTimestamp("2026-11-20", "11:30"),
        status: "APPROVED",
      };

      const alreadyRejected = {
        id: "req-prev-rejected",
        classroom: { id: "aula-1" },
        date: "2026-11-20",
        startsAt: makeTimestamp("2026-11-20", "10:30"),
        endsAt: makeTimestamp("2026-11-20", "11:30"),
        status: "REJECTED",
        rejectionReason: "Motivazione precedente",
      };

      mockGetDocs.mockResolvedValue({
        docs: [
          { id: alreadyApproved.id, data: () => alreadyApproved },
          { id: alreadyRejected.id, data: () => alreadyRejected },
        ],
      });

      const rejected = await rejectOverlappingPendingRequests(approvedBooking);

      expect(rejected).toHaveLength(0);
      expect(mockUpdateDoc).not.toHaveBeenCalled();
    });

    it("ignora le richieste per aule diverse anche se negli stessi orari", async () => {
      const otherClassroomReq = {
        id: "req-other-room",
        classroom: { id: "aula-2" },
        date: "2026-11-20",
        startsAt: makeTimestamp("2026-11-20", "10:00"),
        endsAt: makeTimestamp("2026-11-20", "12:00"),
        status: "PENDING",
      };

      mockGetDocs.mockResolvedValue({
        docs: [{ id: otherClassroomReq.id, data: () => otherClassroomReq }],
      });

      const rejected = await rejectOverlappingPendingRequests(approvedBooking);

      expect(rejected).toHaveLength(0);
      expect(mockUpdateDoc).not.toHaveBeenCalled();
    });
  });

  describe("Criterio 1: Integrazione in approveBookingRequest", () => {
    it("l'approvazione di una richiesta innesca il rifiuto automatico dei conflitti pendenti", async () => {
      const bookingToApprove = {
        id: "req-to-approve",
        classroom: { id: "aula-1", path: "classrooms/aula-1" },
        date: "2026-11-20",
        startsAt: makeTimestamp("2026-11-20", "09:00"),
        endsAt: makeTimestamp("2026-11-20", "11:00"),
        status: "PENDING",
        professor: { id: "prof-1", path: "users/prof-1" },
        professorName: "Prof. Uno",
      };

      const overlappingPending = {
        id: "req-conflict-pending",
        classroom: { id: "aula-1" },
        date: "2026-11-20",
        startsAt: makeTimestamp("2026-11-20", "10:00"),
        endsAt: makeTimestamp("2026-11-20", "12:00"),
        status: "PENDING",
        professor: { id: "prof-2", path: "users/prof-2" },
        professorName: "Prof. Due",
      };

      mockRunTransaction.mockImplementation(async (_db, callback) => {
        const transaction = {
          get: vi.fn().mockResolvedValue({
            exists: () => true,
            data: () => bookingToApprove,
          }),
          update: vi.fn(),
        };
        return callback(transaction);
      });

      // getDoc per il documento approvato e relative entità email
      mockGetDoc.mockImplementation((ref) => {
        if (ref?.path?.includes("classrooms")) {
          return Promise.resolve({ exists: () => true, data: () => ({ name: "Aula 1" }) });
        }
        if (ref?.path?.includes("users")) {
          const contactEmail = ref.id === "prof-1" ? "prof1@example.com" : "prof2@example.com";
          return Promise.resolve({ exists: () => true, data: () => ({ contactEmail }) });
        }
        return Promise.resolve({ exists: () => true, data: () => bookingToApprove });
      });

      // Query per trovare prenotazioni approvate (nessuna) e poi per richieste pendenti sovrapposte
      mockGetDocs
        .mockResolvedValueOnce({ docs: [] }) // findOverlappingApprovedBookings
        .mockResolvedValueOnce({
          docs: [{ id: overlappingPending.id, data: () => overlappingPending }],
        });

      await approveBookingRequest("req-to-approve");

      expect(mockUpdateDoc).toHaveBeenCalledWith(
        expect.objectContaining({ id: "req-conflict-pending" }),
        {
          status: "REJECTED",
          rejectionReason: AUTO_REJECT_REASON_CONFLICT,
        }
      );

      // Una conferma per la richiesta approvata e un rifiuto per quella in conflitto.
      expect(mockSendEmailService).toHaveBeenCalledTimes(2);
      expect(mockSendEmailService).toHaveBeenNthCalledWith(
        1, "prof1@example.com", "Conferma prenotazione", expect.stringContaining("ACCETTATA")
      );
      expect(mockSendEmailService).toHaveBeenNthCalledWith(
        2, "prof2@example.com", "Prenotazione rifiutata", expect.stringContaining("RIFIUTATA")
      );
    });
  });


  describe("Criterio 2 & 3: Rifiuto automatico richieste scadute (autoRejectExpiredBookingRequests)", () => {
    it("rifiuta le richieste pendenti scadute assegnando la motivazione di scadenza", async () => {
      const fixedNow = new Date("2026-11-20T12:00:00.000Z");

      const expiredReq = {
        id: "req-exp-1",
        date: "2026-11-20",
        startTime: "09:00",
        startsAt: new Date("2026-11-20T09:00:00.000Z"),
        status: "PENDING",
      };

      const activeReq = {
        id: "req-act-1",
        date: "2026-11-20",
        startTime: "15:00",
        startsAt: new Date("2026-11-20T15:00:00.000Z"),
        status: "PENDING",
      };

      mockGetDocs.mockResolvedValue({
        docs: [
          { id: expiredReq.id, data: () => expiredReq },
          { id: activeReq.id, data: () => activeReq },
        ],
      });

      const rejected = await autoRejectExpiredBookingRequests({
        now: fixedNow,
        departmentId: "demacs",
      });

      expect(rejected).toHaveLength(1);
      expect(rejected[0].id).toBe("req-exp-1");
      expect(rejected[0].rejectionReason).toBe(AUTO_REJECT_REASON_EXPIRED);

      expect(mockUpdateDoc).toHaveBeenCalledWith(
        expect.objectContaining({ id: "req-exp-1" }),
        {
          status: "REJECTED",
          rejectionReason: AUTO_REJECT_REASON_EXPIRED,
        }
      );

      expect(mockUpdateDoc).not.toHaveBeenCalledWith(
        expect.objectContaining({ id: "req-act-1" }),
        expect.anything()
      );
    });
  });

  describe("Visualizzazione Docente (getProfessorBookingRequests & ProfessorBookingList)", () => {
    it("getProfessorBookingRequests restituisce le richieste rifiutate con la motivazione di rifiuto automatico", async () => {
      const autoRejected = {
        id: "prof-req-expired",
        classroom: { id: "aula-1" },
        date: "2020-01-01",
        startTime: "09:00",
        endTime: "11:00",
        startsAt: new Date("2020-01-01T09:00:00.000Z"),
        endsAt: new Date("2020-01-01T11:00:00.000Z"),
        status: "REJECTED",
        rejectionReason: AUTO_REJECT_REASON_EXPIRED,
      };

      mockGetDocs.mockResolvedValue({
        docs: [{ id: autoRejected.id, data: () => autoRejected }],
      });
      mockGetDoc.mockResolvedValue({ exists: () => false });

      const results = await getProfessorBookingRequests("prof-123");

      expect(results).toHaveLength(1);
      expect(results[0].status).toBe("REJECTED");
      expect(results[0].reason).toBe(AUTO_REJECT_REASON_EXPIRED);
    });

    it("l'interfaccia ProfessorBookingList mostra la motivazione di rifiuto automatico per richieste respinte", async () => {
      const session = {
        user: { uid: "prof-123" },
        profile: { role: "PROFESSOR", department: { id: "demacs" } },
        loading: false,
      };

      const requests = [
        {
          id: "req-auto-conflict",
          classroom: "Aula Turing",
          date: "2026-11-20",
          startTime: "10:00",
          endTime: "12:00",
          status: "REJECTED",
          reason: AUTO_REJECT_REASON_CONFLICT,
        },
      ];

      vi.spyOn(bookingService, "getProfessorBookingRequests").mockResolvedValue(requests);

      render(
        <AuthContext.Provider value={session}>
          <MemoryRouter>
            <ProfessorBookingList />
          </MemoryRouter>
        </AuthContext.Provider>
      );

      expect(await screen.findByText("Aula Turing")).toBeTruthy();
      expect(screen.getAllByText("Rifiutata").length).toBeGreaterThan(0);
      expect(screen.getByText("Motivazione rifiuto:")).toBeTruthy();
      expect(screen.getByText(AUTO_REJECT_REASON_CONFLICT)).toBeTruthy();
    });
  });

  describe("Interfaccia Amministratore (BookingRequests)", () => {
    it("aggiorna immediatamente la lista rimuovendo o rifiutando le richieste in conflitto all'approvazione", async () => {
      const adminSession = {
        user: { uid: "admin-1" },
        profile: { role: "ADMIN", department: { id: "demacs" } },
        loading: false,
      };

      const pendingRequests = [
        {
          id: "req-1",
          classroom: "Aula 1",
          professorName: "Prof. Uno",
          professorUniversityId: "100001",
          date: "2026-11-20",
          startTime: "10:00",
          endTime: "12:00",
          status: "PENDING",
        },
        {
          id: "req-2",
          classroom: "Aula 1",
          professorName: "Prof. Due",
          professorUniversityId: "100002",
          date: "2026-11-20",
          startTime: "11:00",
          endTime: "13:00",
          status: "PENDING",
        },
      ];

      vi.spyOn(bookingService, "getPendingBookingRequests").mockResolvedValue(pendingRequests);
      vi.spyOn(bookingService, "approveBookingRequest").mockResolvedValue();

      render(
        <AuthContext.Provider value={adminSession}>
          <BookingRequests />
        </AuthContext.Provider>
      );

      expect(await screen.findByText("Prof. Uno")).toBeTruthy();
      expect(screen.getByText("Prof. Due")).toBeTruthy();

      const approveButtons = screen.getAllByRole("button", { name: /^approva$/i });
      fireEvent.click(approveButtons[0]);

      await waitFor(() => {
        expect(bookingService.approveBookingRequest).toHaveBeenCalledWith("req-1");
      });

      // Sia req-1 (approvata) che req-2 (in conflitto e auto-rifiutata) escono dalla scheda pendenti
      await waitFor(() => {
        expect(screen.queryByText("Prof. Uno")).toBeNull();
        expect(screen.queryByText("Prof. Due")).toBeNull();
      });
    });
  });
});
