// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AuthContext } from "../contexts/AuthContextValue";

const {
  mockCollection,
  mockAddDoc,
  mockDoc,
  mockGetDocs,
  mockQuery,
  mockWhere,
} = vi.hoisted(() => ({
  mockCollection: vi.fn((_db, name) => ({ name })),
  mockAddDoc: vi.fn(),
  mockDoc: vi.fn((_db, col, id) => ({ collection: col, id })),
  mockGetDocs: vi.fn(),
  mockQuery: vi.fn((...args) => ({ args })),
  mockWhere: vi.fn((field, op, val) => ({ field, op, val })),
}));

vi.mock("firebase/firestore", () => ({
  collection: mockCollection,
  addDoc: mockAddDoc,
  doc: mockDoc,
  getDoc: vi.fn(),
  getDocs: mockGetDocs,
  query: mockQuery,
  where: mockWhere,
  runTransaction: vi.fn(),
  serverTimestamp: vi.fn(),
  deleteDoc: vi.fn(),
  Timestamp: {
    fromDate: vi.fn((date) => ({ toDate: () => date })),
  },
}));

vi.mock("../hooks/useDepartmentAccessRequests", () => ({
  default: () => ({
    requests: [],
    loading: false,
    error: "",
  }),
}));

vi.mock("../firebase/client", () => ({
  auth: {},
  db: { test: "firestore" },
}));

vi.mock("../services/calendarService", () => ({
  getCalendarCatalog: async () => ({
    departments: [{ id: "demacs", name: "DeMaCS" }],
    classrooms: [
      { id: "mt1", name: "Aula MT1", cubo: "22B", departmentId: "demacs" },
    ],
  }),
  getCalendarBookings: async () => [],
}));

import {
  addDaysToDate,
  createRecurringBookingRequests,
} from "../services/bookingService";
import BookingRequestForm from "../components/booking/BookingRequestForm";

function makeTimestamp(timeStr) {
  return {
    toDate: () => ({
      toLocaleTimeString: () => timeStr,
    }),
  };
}

function getFutureDate(daysInAdvance = 5) {
  const date = new Date();
  date.setDate(date.getDate() + daysInAdvance);
  return date.toISOString().split("T")[0];
}

const professorSession = {
  user: { uid: "prof-123", email: "100001@uniroom.test" },
  profile: {
    universityId: "100001",
    email: "100001@uniroom.test",
    displayName: "Prof. Mario Rossi",
    role: "PROFESSOR",
    department: { id: "demacs" },
  },
  loading: false,
};

describe("UNITICKET3-49 - Ripetizione settimanale richieste di prenotazione", () => {
  const baseDate = getFutureDate(5);

  beforeEach(() => {
    vi.clearAllMocks();
    let seq = 0;
    mockAddDoc.mockImplementation(async () => ({ id: `booking-${++seq}` }));
    mockGetDocs.mockResolvedValue({ docs: [] });
  });

  afterEach(() => {
    cleanup();
  });

  describe("addDaysToDate", () => {
    it("aggiunge correttamente 7 giorni gestendo cambio mese e anno", () => {
      expect(addDaysToDate("2026-11-29", 7)).toBe("2026-12-06");
      expect(addDaysToDate("2026-12-28", 7)).toBe("2027-01-04");
      expect(addDaysToDate("2027-01-04", 14)).toBe("2027-01-18");
    });
  });

  describe("createRecurringBookingRequests", () => {
    it("senza repeatWeeks o con repeatWeeks=1 crea una sola richiesta PENDING", async () => {
      const result = await createRecurringBookingRequests({
        departmentId: "demacs",
        classroomId: "mt1",
        professorId: "prof-123",
        professorName: "Prof. Mario Rossi",
        date: baseDate,
        startTime: "10:00",
        endTime: "12:00",
      });

      expect(result).toEqual({
        createdIds: ["booking-1"],
        pendingDates: [baseDate],
        rejectedDates: [],
      });
      expect(mockAddDoc).toHaveBeenCalledTimes(1);
      expect(mockAddDoc.mock.calls[0][1].status).toBe("PENDING");
    });

    it("con repeatWeeks=1 e conflitto lancia errore senza salvare REJECTED", async () => {
      mockGetDocs.mockResolvedValue({
        docs: [
          {
            id: "approved-1",
            data: () => ({
              classroom: { id: "mt1" },
              date: baseDate,
              startsAt: makeTimestamp("09:00"),
              endsAt: makeTimestamp("11:00"),
              status: "APPROVED",
            }),
          },
        ],
      });

      await expect(
        createRecurringBookingRequests({
          departmentId: "demacs",
          classroomId: "mt1",
          professorId: "prof-123",
          professorName: "Prof. Mario Rossi",
          date: baseDate,
          startTime: "10:00",
          endTime: "12:00",
          repeatWeeks: 1,
        })
      ).rejects.toThrow("Richiesta rifiutata");

      expect(mockAddDoc).not.toHaveBeenCalled();
    });

    it("rifiuta valori di repeatWeeks non validi", async () => {
      for (const invalidWeeks of [0, 16, 2.5]) {
        await expect(
          createRecurringBookingRequests({
            departmentId: "demacs",
            classroomId: "mt1",
            professorId: "prof-123",
            professorName: "Prof. Mario Rossi",
            date: baseDate,
            startTime: "10:00",
            endTime: "12:00",
            repeatWeeks: invalidWeeks,
          })
        ).rejects.toThrow("Il numero di settimane");
      }
      expect(mockAddDoc).not.toHaveBeenCalled();
    });

    it("crea 4 richieste PENDING indipendenti a distanza di 7 giorni quando non ci sono conflitti", async () => {
      const expectedDates = [
        baseDate,
        addDaysToDate(baseDate, 7),
        addDaysToDate(baseDate, 14),
        addDaysToDate(baseDate, 21),
      ];

      const result = await createRecurringBookingRequests({
        departmentId: "demacs",
        classroomId: "mt1",
        professorId: "prof-123",
        professorName: "Prof. Mario Rossi",
        date: baseDate,
        startTime: "10:00",
        endTime: "12:00",
        repeatWeeks: 4,
      });

      expect(result).toEqual({
        createdIds: ["booking-1", "booking-2", "booking-3", "booking-4"],
        pendingDates: expectedDates,
        rejectedDates: [],
      });
      expect(mockAddDoc).toHaveBeenCalledTimes(4);
      expectedDates.forEach((expectedDate, index) => {
        const savedPayload = mockAddDoc.mock.calls[index][1];
        expect(savedPayload.date).toBe(expectedDate);
        expect(savedPayload.status).toBe("PENDING");
        expect(savedPayload.classroom).toEqual({ collection: "classrooms", id: "mt1" });
      });
    });

    it("salva come REJECTED la data in conflitto senza bloccare le altre settimane", async () => {
      const week2Date = addDaysToDate(baseDate, 7);
      const expectedDates = [
        baseDate,
        week2Date,
        addDaysToDate(baseDate, 14),
        addDaysToDate(baseDate, 21),
      ];

      mockGetDocs
        .mockResolvedValueOnce({ docs: [] })
        .mockResolvedValueOnce({
          docs: [
            {
              id: "approved-week2",
              data: () => ({
                classroom: { id: "mt1" },
                date: week2Date,
                startsAt: makeTimestamp("10:30"),
                endsAt: makeTimestamp("11:30"),
                status: "APPROVED",
              }),
            },
          ],
        })
        .mockResolvedValueOnce({ docs: [] })
        .mockResolvedValueOnce({ docs: [] });

      const result = await createRecurringBookingRequests({
        departmentId: "demacs",
        classroomId: "mt1",
        professorId: "prof-123",
        professorName: "Prof. Mario Rossi",
        date: baseDate,
        startTime: "10:00",
        endTime: "12:00",
        repeatWeeks: 4,
      });

      expect(result).toEqual({
        createdIds: ["booking-1", "booking-2", "booking-3", "booking-4"],
        pendingDates: [expectedDates[0], expectedDates[2], expectedDates[3]],
        rejectedDates: [week2Date],
      });

      expect(mockAddDoc).toHaveBeenCalledTimes(4);
      expect(mockAddDoc.mock.calls[0][1].status).toBe("PENDING");
      expect(mockAddDoc.mock.calls[1][1].status).toBe("REJECTED");
      expect(mockAddDoc.mock.calls[1][1].rejectionReason).toMatch(
        /^Richiesta rifiutata automaticamente:/
      );
      expect(mockAddDoc.mock.calls[1][1].rejectionReason).toContain("10:30-11:30");
      expect(mockAddDoc.mock.calls[2][1].status).toBe("PENDING");
      expect(mockAddDoc.mock.calls[3][1].status).toBe("PENDING");
    });
  });

  describe("BookingRequestForm - UI ricorrenza settimanale", () => {
    it("di default seleziona 1 settimana e invia una richiesta singola", async () => {
      render(
        <AuthContext.Provider value={professorSession}>
          <BookingRequestForm />
        </AuthContext.Provider>
      );

      await waitFor(() => {
        expect(screen.getByRole("option", { name: /Aula MT1/i })).toBeTruthy();
      });

      const repeatSelect = screen.getByLabelText(/Ripetizione settimanale/i);
      expect(repeatSelect.value).toBe("1");

      fireEvent.change(screen.getByLabelText(/Aula \/ Laboratorio/i), {
        target: { value: "mt1" },
      });
      fireEvent.change(screen.getByLabelText(/Giorno/i), {
        target: { value: baseDate },
      });
      fireEvent.change(screen.getByLabelText(/Ora inizio/i), {
        target: { value: "10:00" },
      });
      fireEvent.change(screen.getByLabelText(/Ora fine/i), {
        target: { value: "12:00" },
      });

      fireEvent.click(screen.getByRole("button", { name: /Invia richiesta/i }));

      await waitFor(() => {
        expect(screen.getByRole("status").textContent).toContain(
          "Richiesta di prenotazione inviata con successo!"
        );
      });

      expect(mockAddDoc).toHaveBeenCalledTimes(1);
    });

    it("permette di ripetere su 3 settimane, salva eventuali conflitti come REJECTED e mostra il riepilogo", async () => {
      const week2Date = addDaysToDate(baseDate, 7);

      mockGetDocs
        .mockResolvedValueOnce({ docs: [] })
        .mockResolvedValueOnce({
          docs: [
            {
              id: "approved-week2",
              data: () => ({
                classroom: { id: "mt1" },
                date: week2Date,
                startsAt: makeTimestamp("10:00"),
                endsAt: makeTimestamp("11:00"),
                status: "APPROVED",
              }),
            },
          ],
        })
        .mockResolvedValueOnce({ docs: [] });

      render(
        <AuthContext.Provider value={professorSession}>
          <BookingRequestForm />
        </AuthContext.Provider>
      );

      await waitFor(() => {
        expect(screen.getByRole("option", { name: /Aula MT1/i })).toBeTruthy();
      });

      fireEvent.change(screen.getByLabelText(/Aula \/ Laboratorio/i), {
        target: { value: "mt1" },
      });
      fireEvent.change(screen.getByLabelText(/Giorno/i), {
        target: { value: baseDate },
      });
      fireEvent.change(screen.getByLabelText(/Ora inizio/i), {
        target: { value: "10:00" },
      });
      fireEvent.change(screen.getByLabelText(/Ora fine/i), {
        target: { value: "12:00" },
      });
      const repeatSelect = screen.getByLabelText(/Ripetizione settimanale/i);
      fireEvent.change(repeatSelect, { target: { value: "3" } });

      expect(screen.getByText(/Verranno create 3 richieste settimanali/i)).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: /Invia richiesta/i }));

      await waitFor(() => {
        const statusText = screen.getByRole("status").textContent;
        expect(statusText).toContain("2 richieste inviate in attesa di approvazione");
        expect(statusText).toContain("1 rifiutate automaticamente per conflitto");
        expect(statusText).toContain(week2Date);
      });

      expect(mockAddDoc).toHaveBeenCalledTimes(3);
      expect(repeatSelect.value).toBe("1");
    });
  });
});
