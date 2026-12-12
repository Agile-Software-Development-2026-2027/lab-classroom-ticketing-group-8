// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";

import ProfessorBookingList from "../components/booking/ProfessorBookingList";
import { AuthContext } from "../contexts/AuthContextValue";
import { rescheduleBookingRequest } from "../services/bookingService";
import * as bookingService from "../services/bookingService";
import { getDoc, getDocs, updateDoc } from "firebase/firestore";

vi.mock("../firebase/client", () => ({
  auth: {},
  db: { test: "firestore" },
}));

vi.mock("firebase/firestore", () => ({
  collection: vi.fn((_db, name) => ({ name })),
  doc: vi.fn((_db, collectionName, id) => ({
    id,
    collection: collectionName,
    path: `${collectionName}/${id}`,
  })),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  query: vi.fn((...args) => ({ args })),
  where: vi.fn((field, op, val) => ({ field, op, val })),
  runTransaction: vi.fn(),
  serverTimestamp: vi.fn(() => ({ type: "serverTimestamp" })),
  deleteDoc: vi.fn(),
  updateDoc: vi.fn(),
  Timestamp: {
    fromDate: vi.fn((date) => ({
      toDate: () => date,
    })),
  },
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function getFutureDate(daysInAdvance = 5) {
  const date = new Date();
  date.setDate(date.getDate() + daysInAdvance);
  return date.toISOString().split("T")[0];
}

function makeTimestamp(timeStr) {
  return {
    toDate: () => ({
      toLocaleTimeString: () => timeStr,
    }),
  };
}

const professorSession = {
  user: { uid: "prof-123" },
  profile: {
    role: "PROFESSOR",
    email: "docente@uniroom.test",
    universityId: "100001",
    displayName: "Prof. Test",
    department: { id: "demacs" },
  },
  loading: false,
};

function renderComponent(session = professorSession) {
  return render(
    <AuthContext.Provider value={session}>
      <MemoryRouter>
        <ProfessorBookingList />
      </MemoryRouter>
    </AuthContext.Provider>
  );
}

describe("UNITICKET3-36 - Service rescheduleBookingRequest", () => {
  const currentDate = getFutureDate(5);
  const nextDate = getFutureDate(10);

  beforeEach(() => {
    vi.clearAllMocks();
    getDocs.mockResolvedValue({ docs: [] });
    updateDoc.mockResolvedValue(undefined);
  });

  function mockExistingBooking(overrides = {}) {
    getDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({
        classroom: { id: "mt1" },
        department: { id: "demacs" },
        professor: { id: "prof-123" },
        professorName: "Prof. Test",
        date: currentDate,
        startsAt: makeTimestamp("10:00"),
        endsAt: makeTimestamp("12:00"),
        status: "APPROVED",
        ...overrides,
      }),
    });
  }

  it("rifiuta se requestId non è specificato", async () => {
    await expect(
      rescheduleBookingRequest("", {
        date: nextDate,
        startTime: "14:00",
        endTime: "16:00",
      })
    ).rejects.toThrow("ID della richiesta obbligatorio.");
    expect(updateDoc).not.toHaveBeenCalled();
  });

  it("rifiuta se la richiesta non esiste su Firestore", async () => {
    getDoc.mockResolvedValue({ exists: () => false });

    await expect(
      rescheduleBookingRequest("req-missing", {
        date: nextDate,
        startTime: "14:00",
        endTime: "16:00",
      })
    ).rejects.toThrow("Richiesta di prenotazione non trovata.");
    expect(updateDoc).not.toHaveBeenCalled();
  });

  it("impedisce a un altro professore di modificare la richiesta", async () => {
    mockExistingBooking({ professor: { id: "altro-prof" } });

    await expect(
      rescheduleBookingRequest(
        "req-1",
        { date: nextDate, startTime: "14:00", endTime: "16:00" },
        "prof-123"
      )
    ).rejects.toThrow("Non sei autorizzato a modificare questa richiesta.");
    expect(updateDoc).not.toHaveBeenCalled();
  });

  it("impedisce la modifica se la prenotazione non è APPROVED (PENDING o REJECTED)", async () => {
    mockExistingBooking({ status: "PENDING" });
    await expect(
      rescheduleBookingRequest(
        "req-pending",
        { date: nextDate, startTime: "14:00", endTime: "16:00" },
        "prof-123"
      )
    ).rejects.toThrow("È possibile modificare solo prenotazioni approvate.");

    mockExistingBooking({ status: "REJECTED" });
    await expect(
      rescheduleBookingRequest(
        "req-rejected",
        { date: nextDate, startTime: "14:00", endTime: "16:00" },
        "prof-123"
      )
    ).rejects.toThrow("È possibile modificare solo prenotazioni approvate.");

    expect(updateDoc).not.toHaveBeenCalled();
  });

  it("impedisce la modifica di prenotazioni passate", async () => {
    mockExistingBooking({
      date: "2020-01-10",
      startsAt: new Date("2020-01-10T10:00:00.000Z"),
      endsAt: new Date("2020-01-10T12:00:00.000Z"),
    });

    await expect(
      rescheduleBookingRequest(
        "req-past",
        { date: nextDate, startTime: "14:00", endTime: "16:00" },
        "prof-123"
      )
    ).rejects.toThrow("Non è possibile modificare prenotazioni passate.");
    expect(updateDoc).not.toHaveBeenCalled();
  });

  it("valida preavviso minimo, fascia oraria 08:30-19:30 e durata minima", async () => {
    const today = new Date().toISOString().split("T")[0];

    mockExistingBooking({
      startsAt: new Date("2099-05-10T10:00:00.000Z"),
      endsAt: new Date("2099-05-10T12:00:00.000Z"),
    });

    await expect(
      rescheduleBookingRequest(
        "req-1",
        { date: today, startTime: "10:00", endTime: "12:00" },
        "prof-123"
      )
    ).rejects.toThrow("almeno un giorno di preavviso");

    await expect(
      rescheduleBookingRequest(
        "req-1",
        { date: nextDate, startTime: "08:00", endTime: "10:00" },
        "prof-123"
      )
    ).rejects.toThrow("08:30");

    await expect(
      rescheduleBookingRequest(
        "req-1",
        { date: nextDate, startTime: "18:00", endTime: "20:00" },
        "prof-123"
      )
    ).rejects.toThrow("19:30");

    await expect(
      rescheduleBookingRequest(
        "req-1",
        { date: nextDate, startTime: "10:00", endTime: "10:30" },
        "prof-123"
      )
    ).rejects.toThrow("almeno un'ora");

    expect(updateDoc).not.toHaveBeenCalled();
  });

  it("impedisce il salvataggio se data e orario sono identici a quelli attuali", async () => {
    const futureInstantStart = new Date(`${currentDate}T10:00:00.000Z`);
    const futureInstantEnd = new Date(`${currentDate}T12:00:00.000Z`);
    mockExistingBooking({
      startsAt: {
        toDate: () => ({
          getTime: () => futureInstantStart.getTime(),
          toLocaleTimeString: () => "10:00",
        }),
      },
      endsAt: {
        toDate: () => ({
          getTime: () => futureInstantEnd.getTime(),
          toLocaleTimeString: () => "12:00",
        }),
      },
    });

    await expect(
      rescheduleBookingRequest(
        "req-1",
        { date: currentDate, startTime: "10:00", endTime: "12:00" },
        "prof-123"
      )
    ).rejects.toThrow("Seleziona una nuova data o un nuovo orario");
    expect(updateDoc).not.toHaveBeenCalled();
  });

  it("rifiuta lo spostamento se sul nuovo slot esiste un'altra prenotazione APPROVED", async () => {
    mockExistingBooking({
      startsAt: new Date("2099-05-10T10:00:00.000Z"),
      endsAt: new Date("2099-05-10T12:00:00.000Z"),
    });

    getDocs.mockResolvedValue({
      docs: [
        {
          id: "other-approved",
          data: () => ({
            classroom: { id: "mt1" },
            date: nextDate,
            startsAt: makeTimestamp("14:00"),
            endsAt: makeTimestamp("16:00"),
            status: "APPROVED",
          }),
        },
      ],
    });

    await expect(
      rescheduleBookingRequest(
        "req-1",
        { date: nextDate, startTime: "15:00", endTime: "17:00" },
        "prof-123"
      )
    ).rejects.toThrow("14:00-16:00");
    expect(updateDoc).not.toHaveBeenCalled();
  });

  it("aggiorna data, orari e riporta lo stato a PENDING su Firestore", async () => {
    mockExistingBooking({
      startsAt: new Date("2099-05-10T10:00:00.000Z"),
      endsAt: new Date("2099-05-10T12:00:00.000Z"),
    });

    const result = await rescheduleBookingRequest(
      "req-1",
      { date: nextDate, startTime: "14:00", endTime: "16:00" },
      "prof-123"
    );

    expect(updateDoc).toHaveBeenCalledTimes(1);
    const [refArg, payloadArg] = updateDoc.mock.calls[0];
    expect(refArg).toEqual({
      id: "req-1",
      collection: "bookingRequest",
      path: "bookingRequest/req-1",
    });
    expect(payloadArg.date).toBe(nextDate);
    expect(payloadArg.status).toBe("PENDING");
    expect(payloadArg.startsAt).toBeDefined();
    expect(payloadArg.endsAt).toBeDefined();
    expect(result).toMatchObject({
      id: "req-1",
      date: nextDate,
      startTime: "14:00",
      endTime: "16:00",
      status: "PENDING",
    });
  });
});

describe("UNITICKET3-36 - UI ProfessorBookingList Spostamento", () => {
  const currentDate = getFutureDate(5);
  const nextDate = getFutureDate(12);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("mostra il pulsante 'Modifica data/orario' solo per prenotazioni APPROVED future", async () => {
    vi.spyOn(bookingService, "getProfessorBookingRequests").mockResolvedValue([
      {
        id: "req-approved-future",
        classroom: "Aula MT1",
        date: currentDate,
        startTime: "10:00",
        endTime: "12:00",
        status: "APPROVED",
        startsAt: new Date("2099-06-01T10:00:00.000Z"),
      },
      {
        id: "req-pending-future",
        classroom: "Aula MT2",
        date: currentDate,
        startTime: "14:00",
        endTime: "16:00",
        status: "PENDING",
        startsAt: new Date("2099-06-01T14:00:00.000Z"),
      },
      {
        id: "req-approved-past",
        classroom: "Aula MT3",
        date: "2020-01-10",
        startTime: "09:00",
        endTime: "11:00",
        status: "APPROVED",
        startsAt: new Date("2020-01-10T09:00:00.000Z"),
      },
    ]);

    renderComponent();

    await waitFor(() => {
      expect(screen.getByText("Aula MT1")).toBeTruthy();
    });

    const editButtons = screen.getAllByRole("button", {
      name: /Modifica data\/orario/i,
    });
    expect(editButtons).toHaveLength(1);
  });

  it("apre il form precompilato, salva la modifica e riporta la card in stato In attesa", async () => {
    vi.spyOn(bookingService, "getProfessorBookingRequests").mockResolvedValue([
      {
        id: "req-1",
        classroom: "Aula MT1",
        date: currentDate,
        startTime: "10:00",
        endTime: "12:00",
        status: "APPROVED",
        startsAt: new Date("2099-06-01T10:00:00.000Z"),
      },
    ]);

    const rescheduleSpy = vi
      .spyOn(bookingService, "rescheduleBookingRequest")
      .mockResolvedValue({
        id: "req-1",
        date: nextDate,
        startTime: "15:00",
        endTime: "17:00",
        status: "PENDING",
        startsAt: new Date("2099-06-08T15:00:00.000Z"),
      });

    renderComponent();

    const editBtn = await screen.findByRole("button", {
      name: /Modifica data\/orario/i,
    });
    fireEvent.click(editBtn);

    const dateInput = screen.getByLabelText("Nuova data");
    const startInput = screen.getByLabelText("Nuova ora inizio");
    const endInput = screen.getByLabelText("Nuova ora fine");

    expect(dateInput.value).toBe(currentDate);
    expect(startInput.value).toBe("10:00");
    expect(endInput.value).toBe("12:00");

    fireEvent.change(dateInput, { target: { value: nextDate } });
    fireEvent.change(startInput, { target: { value: "15:00" } });
    fireEvent.change(endInput, { target: { value: "17:00" } });

    fireEvent.click(screen.getByRole("button", { name: "Salva modifica" }));

    await waitFor(() => {
      expect(rescheduleSpy).toHaveBeenCalledWith(
        "req-1",
        { date: nextDate, startTime: "15:00", endTime: "17:00" },
        "prof-123"
      );
      expect(screen.getByRole("alert").textContent).toContain(
        "tornata in attesa di approvazione"
      );
    });

    expect(screen.getAllByText("In attesa").length).toBeGreaterThan(0);
    expect(screen.getByText(nextDate)).toBeTruthy();
    expect(screen.getByText("15:00 - 17:00")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /Modifica data\/orario/i })
    ).toBeNull();
  });

  it("mostra un messaggio di errore se rescheduleBookingRequest fallisce", async () => {
    vi.spyOn(bookingService, "getProfessorBookingRequests").mockResolvedValue([
      {
        id: "req-1",
        classroom: "Aula MT1",
        date: currentDate,
        startTime: "10:00",
        endTime: "12:00",
        status: "APPROVED",
        startsAt: new Date("2099-06-01T10:00:00.000Z"),
      },
    ]);

    vi.spyOn(bookingService, "rescheduleBookingRequest").mockRejectedValue(
      new Error("Modifica non consentita: slot già occupato.")
    );

    renderComponent();

    fireEvent.click(
      await screen.findByRole("button", { name: /Modifica data\/orario/i })
    );
    fireEvent.change(screen.getByLabelText("Nuova data"), {
      target: { value: nextDate },
    });
    fireEvent.click(screen.getByRole("button", { name: "Salva modifica" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Modifica non consentita: slot già occupato."
      );
    });
  });
});
