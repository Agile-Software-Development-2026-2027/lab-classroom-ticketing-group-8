// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import BookingRequests from "../pages/BookingRequests";
import ProfessorBookingList from "../components/booking/ProfessorBookingList";
import { AuthContext } from "../contexts/AuthContextValue";
import * as bookingService from "../services/bookingService";
import * as calendarService from "../services/calendarService";

const {
  mockDoc,
  mockGetDocs,
  mockGetDoc,
  mockQuery,
  mockWhere,
  mockCollection,
  mockRunTransaction,
  mockSendBulkCancellationEmail,
  mockEmailJsSend,
} = vi.hoisted(() => ({
  mockDoc: vi.fn(),
  mockGetDocs: vi.fn(),
  mockGetDoc: vi.fn(),
  mockQuery: vi.fn(),
  mockWhere: vi.fn(),
  mockCollection: vi.fn(),
  mockRunTransaction: vi.fn(),
  mockSendBulkCancellationEmail: vi.fn(),
  mockEmailJsSend: vi.fn(),
}));

vi.mock("firebase/firestore", () => ({
  collection: mockCollection,
  doc: mockDoc,
  getDoc: mockGetDoc,
  getDocs: mockGetDocs,
  query: mockQuery,
  where: mockWhere,
  serverTimestamp: vi.fn(),
  runTransaction: mockRunTransaction,
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
  Timestamp: {
    fromDate: (date) => ({
      toDate: () => date,
      toMillis: () => date.getTime(),
    }),
  },
}));

vi.mock("../firebase/client", () => ({
  db: {},
}));

vi.mock("@emailjs/browser", () => ({
  default: {
    send: mockEmailJsSend,
  },
}));

vi.mock("../services/emailService", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    sendEmailService: vi.fn(),
    sendBulkCancellationEmail: mockSendBulkCancellationEmail,
  };
});

import {
  bulkCancelClassroomBookings,
  getActiveClassroomBookings,
} from "../services/bookingService";

function makeTimestamp(dateStr, timeStr) {
  const dt = new Date(`${dateStr}T${timeStr}:00`);
  return {
    toDate: () => ({
      toLocaleTimeString: () => timeStr,
      getTime: () => dt.getTime(),
    }),
  };
}

describe("Bulk Classroom Cancellation & Professor Notification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDoc.mockImplementation((_db, coll, id) => ({
      id,
      path: `${coll}/${id}`,
    }));
    mockCollection.mockImplementation((_db, name) => ({ path: name }));
    mockWhere.mockImplementation((field, op, val) => ({ field, op, val }));
    mockQuery.mockImplementation((coll, ...clauses) => ({ coll, clauses }));
    mockSendBulkCancellationEmail.mockResolvedValue({ status: 200 });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  describe("Service: bulkCancelClassroomBookings & getActiveClassroomBookings", () => {
    it("annulla tutte le prenotazioni attive (PENDING e APPROVED) dell'aula e notifica ogni docente con i dettagli", async () => {
      const bookings = [
        {
          id: "b-1",
          data: () => ({
            classroom: { id: "cf3", path: "classrooms/cf3" },
            department: { id: "demacs", path: "departments/demacs" },
            professor: { id: "prof-1", path: "users/prof-1" },
            professorName: "Prof. Rossi",
            date: "2027-01-12",
            startsAt: makeTimestamp("2027-01-12", "09:00"),
            endsAt: makeTimestamp("2027-01-12", "11:00"),
            status: "APPROVED",
          }),
        },
        {
          id: "b-2",
          data: () => ({
            classroom: { id: "cf3", path: "classrooms/cf3" },
            department: { id: "demacs", path: "departments/demacs" },
            professor: { id: "prof-1", path: "users/prof-1" },
            professorName: "Prof. Rossi",
            date: "2027-01-13",
            startsAt: makeTimestamp("2027-01-13", "14:00"),
            endsAt: makeTimestamp("2027-01-13", "16:00"),
            status: "PENDING",
          }),
        },
        {
          id: "b-3",
          data: () => ({
            classroom: { id: "cf3", path: "classrooms/cf3" },
            department: { id: "demacs", path: "departments/demacs" },
            professor: { id: "prof-2", path: "users/prof-2" },
            professorName: "Prof. Bianchi",
            date: "2027-01-14",
            startsAt: makeTimestamp("2027-01-14", "10:00"),
            endsAt: makeTimestamp("2027-01-14", "12:00"),
            status: "APPROVED",
          }),
        },
        {
          id: "b-ignored",
          data: () => ({
            classroom: { id: "cf3", path: "classrooms/cf3" },
            department: { id: "demacs", path: "departments/demacs" },
            professor: { id: "prof-3", path: "users/prof-3" },
            professorName: "Prof. Verdi",
            date: "2027-01-15",
            startsAt: makeTimestamp("2027-01-15", "09:00"),
            endsAt: makeTimestamp("2027-01-15", "10:00"),
            status: "REJECTED",
          }),
        },
      ];

      mockGetDocs.mockResolvedValue({ docs: bookings });

      const docMap = {
        "classrooms/cf3": { name: "CF3" },
        "users/prof-1": {
          displayName: "Prof. Mario Rossi",
          contactEmail: "rossi@unical.it",
        },
        "users/prof-2": {
          displayName: "Prof. Luca Bianchi",
          contactEmail: "bianchi@unical.it",
        },
      };

      mockGetDoc.mockImplementation(async (ref) => ({
        exists: () => Boolean(docMap[ref.path]),
        data: () => docMap[ref.path],
      }));

      const updates = [];
      mockRunTransaction.mockImplementation(async (_db, callback) => {
        const tx = {
          get: async (ref) => {
            const match = bookings.find((b) => `bookingRequest/${b.id}` === ref.path);
            return {
              exists: () => Boolean(match),
              data: () => match?.data(),
            };
          },
          update: (ref, payload) => {
            updates.push({ path: ref.path, payload });
          },
        };
        await callback(tx);
      });

      const result = await bulkCancelClassroomBookings({
        departmentId: "demacs",
        classroomId: "cf3",
        reason: "Aula CF3 inagibile",
      });

      expect(result.cancelledBookings).toHaveLength(3);
      expect(result.failedBookings).toHaveLength(0);
      expect(updates).toEqual([
        {
          path: "bookingRequest/b-1",
          payload: { status: "CANCELLED", cancellationReason: "Aula CF3 inagibile" },
        },
        {
          path: "bookingRequest/b-2",
          payload: { status: "CANCELLED", cancellationReason: "Aula CF3 inagibile" },
        },
        {
          path: "bookingRequest/b-3",
          payload: { status: "CANCELLED", cancellationReason: "Aula CF3 inagibile" },
        },
      ]);

      expect(mockSendBulkCancellationEmail).toHaveBeenCalledTimes(2);
      expect(mockSendBulkCancellationEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          professorName: "Prof. Mario Rossi",
          toEmail: "rossi@unical.it",
          cancellationReason: "Aula CF3 inagibile",
          bookings: [
            { classroomName: "CF3", date: "2027-01-12", startTime: "09:00", endTime: "11:00" },
            { classroomName: "CF3", date: "2027-01-13", startTime: "14:00", endTime: "16:00" },
          ],
        })
      );
      expect(mockSendBulkCancellationEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          professorName: "Prof. Luca Bianchi",
          toEmail: "bianchi@unical.it",
          bookings: [
            { classroomName: "CF3", date: "2027-01-14", startTime: "10:00", endTime: "12:00" },
          ],
        })
      );
      expect(result.notifiedProfessors).toHaveLength(2);
    });

    it("esclude dalla notifica email le prenotazioni il cui annullamento fallisce", async () => {
      const bookings = [
        {
          id: "b-ok",
          data: () => ({
            classroom: { id: "cf3", path: "classrooms/cf3" },
            department: { id: "demacs", path: "departments/demacs" },
            professor: { id: "prof-1", path: "users/prof-1" },
            professorName: "Prof. Rossi",
            date: "2027-01-12",
            startsAt: makeTimestamp("2027-01-12", "09:00"),
            endsAt: makeTimestamp("2027-01-12", "11:00"),
            status: "APPROVED",
          }),
        },
        {
          id: "b-fail-same-prof",
          data: () => ({
            classroom: { id: "cf3", path: "classrooms/cf3" },
            department: { id: "demacs", path: "departments/demacs" },
            professor: { id: "prof-1", path: "users/prof-1" },
            professorName: "Prof. Rossi",
            date: "2027-01-13",
            startsAt: makeTimestamp("2027-01-13", "14:00"),
            endsAt: makeTimestamp("2027-01-13", "16:00"),
            status: "PENDING",
          }),
        },
        {
          id: "b-fail-only-prof2",
          data: () => ({
            classroom: { id: "cf3", path: "classrooms/cf3" },
            department: { id: "demacs", path: "departments/demacs" },
            professor: { id: "prof-2", path: "users/prof-2" },
            professorName: "Prof. Bianchi",
            date: "2027-01-14",
            startsAt: makeTimestamp("2027-01-14", "10:00"),
            endsAt: makeTimestamp("2027-01-14", "12:00"),
            status: "APPROVED",
          }),
        },
      ];

      mockGetDocs.mockResolvedValue({ docs: bookings });

      const docMap = {
        "classrooms/cf3": { name: "CF3" },
        "users/prof-1": {
          displayName: "Prof. Mario Rossi",
          contactEmail: "rossi@unical.it",
        },
        "users/prof-2": {
          displayName: "Prof. Luca Bianchi",
          contactEmail: "bianchi@unical.it",
        },
      };

      mockGetDoc.mockImplementation(async (ref) => ({
        exists: () => Boolean(docMap[ref.path]),
        data: () => docMap[ref.path],
      }));

      mockRunTransaction.mockImplementation(async (_db, callback) => {
        const tx = {
          get: async (ref) => {
            if (ref.path !== "bookingRequest/b-ok") {
              throw new Error("Permesso negato su questa prenotazione");
            }
            return {
              exists: () => true,
              data: () => bookings[0].data(),
            };
          },
          update: vi.fn(),
        };
        await callback(tx);
      });

      const result = await bulkCancelClassroomBookings({
        departmentId: "demacs",
        classroomIds: ["cf3"],
      });

      expect(result.cancelledBookings.map((b) => b.id)).toEqual(["b-ok"]);
      expect(result.failedBookings.map((b) => b.id)).toEqual([
        "b-fail-same-prof",
        "b-fail-only-prof2",
      ]);

      // Solo Prof. Rossi riceve l'email e SOLO con b-ok; Prof. Bianchi non riceve alcuna email
      expect(mockSendBulkCancellationEmail).toHaveBeenCalledTimes(1);
      expect(mockSendBulkCancellationEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          toEmail: "rossi@unical.it",
          bookings: [
            { classroomName: "CF3", date: "2027-01-12", startTime: "09:00", endTime: "11:00" },
          ],
        })
      );
    });

    it("valida parametri obbligatori e limite lunghezza motivazione", async () => {
      await expect(
        bulkCancelClassroomBookings({ departmentId: "", classroomId: "cf3" })
      ).rejects.toThrow("Dipartimento amministratore non assegnato.");

      await expect(
        bulkCancelClassroomBookings({ departmentId: "demacs", classroomIds: [] })
      ).rejects.toThrow("Seleziona almeno un'aula.");

      await expect(
        bulkCancelClassroomBookings({
          departmentId: "demacs",
          classroomId: "cf3",
          reason: "x".repeat(501),
        })
      ).rejects.toThrow(
        "La motivazione dell'annullamento non può superare 500 caratteri."
      );

      expect(await getActiveClassroomBookings({ departmentId: "demacs", classroomIds: [] })).toEqual([]);
    });

    it("sendBulkCancellationEmail formatta i dettagli delle prenotazioni per EmailJS", async () => {
      vi.stubEnv("VITE_EMAILJS_IS_ACTIVE", "true");
      vi.stubEnv("VITE_EMAILJS_TEMPLATE_CANCELLATION_ID", "tmpl-cancel");
      mockEmailJsSend.mockResolvedValue({ status: 200, text: "OK" });

      const actualEmailModule = await vi.importActual("../services/emailService");
      await actualEmailModule.sendBulkCancellationEmail({
        professorName: "Prof. Rossi",
        toEmail: "rossi@unical.it",
        cancellationReason: "Inagibilità CF3",
        bookings: [
          { classroomName: "CF3", date: "2027-01-12", startTime: "09:00", endTime: "11:00" },
          { classroomName: "CF3", date: "2027-01-13", startTime: "14:00", endTime: "16:00" },
        ],
      });

      expect(mockEmailJsSend).toHaveBeenCalledWith(
        undefined,
        "tmpl-cancel",
        expect.objectContaining({
          professor_name: "Prof. Rossi",
          classroom_name: "CF3",
          booking_date: "2027-01-12, 2027-01-13",
          start_time: "09:00, 14:00",
          end_time: "11:00, 16:00",
          bookings_count: "2",
          cancellation_reason: "Inagibilità CF3",
          to_email: "rossi@unical.it",
          cancelled_bookings:
            "CF3 | 2027-01-12 | 09:00 - 11:00\nCF3 | 2027-01-13 | 14:00 - 16:00",
        }),
        expect.any(Object)
      );
    });
  });

  describe("UI: BookingRequests & BulkClassroomCancellation & ProfessorBookingList", () => {
    const adminSession = {
      user: { uid: "admin-demacs" },
      profile: {
        role: "ADMIN",
        department: { id: "demacs" },
      },
      loading: false,
    };

    it("consente all'amministratore di selezionare un'aula, confermare e vedere il riepilogo di annullamento e notifiche", async () => {
      vi.spyOn(bookingService, "getPendingBookingRequests").mockResolvedValue([]);
      vi.spyOn(calendarService, "getCalendarCatalog").mockResolvedValue({
        departments: [{ id: "demacs", name: "DeMaCS" }],
        classrooms: [
          { id: "cf3", name: "CF3", cubo: "30B", departmentId: "demacs" },
          { id: "aula-altro", name: "Altra Aula", cubo: "1C", departmentId: "dispes" },
        ],
      });
      vi.spyOn(bookingService, "getActiveClassroomBookings").mockResolvedValue([
        {
          id: "b-1",
          classroomId: "cf3",
          classroomName: "CF3",
          date: "2027-01-12",
          startTime: "09:00",
          endTime: "11:00",
          status: "APPROVED",
          professorName: "Prof. Rossi",
        },
      ]);
      const bulkSpy = vi
        .spyOn(bookingService, "bulkCancelClassroomBookings")
        .mockResolvedValue({
          cancelledBookings: [{ id: "b-1" }],
          failedBookings: [],
          notifiedProfessors: [{ professorId: "prof-1", contactEmail: "rossi@unical.it" }],
          failedNotifications: [],
        });

      render(
        <AuthContext.Provider value={adminSession}>
          <BookingRequests />
        </AuthContext.Provider>
      );

      fireEvent.click(
        await screen.findByRole("button", { name: "Annulla prenotazioni per aula" })
      );

      expect(
        screen.getByRole("button", { name: "Chiudi annullamento per aula" })
      ).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Chiudi" })).toBeNull();

      const cf3Checkbox = await screen.findByLabelText("CF3 (Cubo 30B)");
      expect(screen.queryByLabelText(/Altra Aula/i)).toBeNull();

      fireEvent.click(cf3Checkbox);

      expect(
        await screen.findByText(/Prenotazioni attive che verranno annullate:/i)
      ).toBeTruthy();

      fireEvent.change(
        screen.getByLabelText(/Motivazione dell'annullamento/i),
        { target: { value: "Emergenza CF3" } }
      );

      fireEvent.click(
        screen.getByRole("button", { name: "Annulla prenotazioni selezionate" })
      );

      expect(screen.getByRole("alertdialog")).toBeTruthy();

      fireEvent.click(
        screen.getByRole("button", { name: "Conferma annullamento" })
      );

      await waitFor(() => {
        expect(bulkSpy).toHaveBeenCalledWith({
          departmentId: "demacs",
          classroomIds: ["cf3"],
          reason: "Emergenza CF3",
        });
      });

      expect(
        await screen.findByText(
          "Annullate 1 prenotazione. Notifiche inviate a 1 docente."
        )
      ).toBeTruthy();
    });

    it("mostra lo stato Annullata e la motivazione nell'elenco del docente", async () => {
      const profSession = {
        user: { uid: "prof-1" },
        profile: { role: "PROFESSOR", department: { id: "demacs" } },
        loading: false,
      };

      vi.spyOn(bookingService, "getProfessorBookingRequests").mockResolvedValue([
        {
          id: "req-cancelled",
          classroom: "CF3 (Cubo 30B)",
          date: "2027-01-12",
          startTime: "09:00",
          endTime: "11:00",
          status: "CANCELLED",
          reason: "Aula CF3 inagibile",
        },
      ]);

      render(
        <AuthContext.Provider value={profSession}>
          <MemoryRouter>
            <ProfessorBookingList />
          </MemoryRouter>
        </AuthContext.Provider>
      );

      expect(await screen.findByText("CF3 (Cubo 30B)")).toBeTruthy();
      expect(screen.getAllByText("Annullata").length).toBeGreaterThan(0);
      expect(screen.getByText("Motivazione annullamento:")).toBeTruthy();
      expect(screen.getByText("Aula CF3 inagibile")).toBeTruthy();
      expect(screen.queryByRole("button", { name: /cancella/i })).toBeNull();
    });
  });
});
