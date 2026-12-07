// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AuthContext } from "../contexts/AuthContextValue";
import BookingRequests from "../pages/BookingRequests";
import {
  getPendingBookingRequests,
  getDepartmentBookingRequests,
  approveBookingRequest,
  rejectBookingRequest,
} from "../services/bookingService";

vi.mock("../firebase/client", () => ({ db: {}, auth: {} }));
vi.mock("../services/bookingService", () => ({
  getPendingBookingRequests: vi.fn(),
  getDepartmentBookingRequests: vi.fn(),
  approveBookingRequest: vi.fn(),
  rejectBookingRequest: vi.fn(),
  isBookingOverlapping: vi.fn(() => false),
  AUTO_REJECT_REASON_CONFLICT: "Conflitto orario",
}));

const adminSession = {
  user: { uid: "admin-demacs" },
  profile: { role: "ADMIN", department: { id: "demacs" } },
  loading: false,
};

const requests = [
  {
    id: "req-1",
    classroom: "Aula Turing",
    professorName: "Prof. Rossi",
    professorUniversityId: "100001",
    date: "2026-12-10",
    startTime: "09:00",
    endTime: "11:00",
    status: "PENDING",
  },
  {
    id: "req-2",
    classroom: "Aula Fermi",
    professorName: "Prof. Bianchi",
    professorUniversityId: "100002",
    date: "2026-12-12",
    startTime: "10:00",
    endTime: "12:00",
    status: "APPROVED",
  },
  {
    id: "req-3",
    classroom: "Aula Turing",
    professorName: "Prof. Verdi",
    professorUniversityId: "100003",
    date: "2026-12-15",
    startTime: "14:00",
    endTime: "16:00",
    status: "REJECTED",
    rejectionReason: "Manutenzione straordinaria",
  },
  {
    id: "req-4",
    classroom: "Aula Turing",
    professorName: "Prof. Neri",
    professorUniversityId: "100004",
    date: "2026-12-10",
    startTime: "14:00",
    endTime: "16:00",
    status: "PENDING",
  },
];

function renderPage(session = adminSession) {
  return render(
    <AuthContext.Provider value={session}>
      <BookingRequests />
    </AuthContext.Provider>
  );
}

function cards() {
  const list = screen.queryByRole("list", { name: /Elenco richieste/i });
  return list ? within(list).getAllByRole("listitem") : [];
}

function countText() {
  return screen.getByText(/Richieste visualizzate:/).textContent;
}

async function showAllRequests() {
  fireEvent.click(screen.getByRole("tab", { name: "Tutte le richieste" }));
  await waitFor(() => expect(cards()).toHaveLength(4));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getPendingBookingRequests).mockResolvedValue(
    requests.filter((request) => request.status === "PENDING")
  );
  vi.mocked(getDepartmentBookingRequests).mockImplementation(async (_departmentId, status) =>
    status === "ALL" ? requests : requests.filter((request) => request.status === status)
  );
  vi.mocked(approveBookingRequest).mockResolvedValue(undefined);
  vi.mocked(rejectBookingRequest).mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
});

describe("UNITICKET3-38 - Administrator filters, search and sorting", () => {
  it("keeps pending requests as the initial view and displays the dynamic count", async () => {
    renderPage();
    await waitFor(() => expect(cards()).toHaveLength(2));
    expect(countText()).toContain("2");
    expect(getPendingBookingRequests).toHaveBeenCalledWith("demacs");
  });

  it("filters by exact booking date", async () => {
    renderPage();
    await showAllRequests();
    fireEvent.change(screen.getByLabelText("Data"), {
      target: { value: "2026-12-10" },
    });
    expect(cards()).toHaveLength(2);
    expect(cards()[0].textContent).toContain("Prof. Rossi");
    expect(cards()[1].textContent).toContain("Prof. Neri");
    expect(countText()).toContain("2");
  });

  it("filters by classroom", async () => {
    renderPage();
    await showAllRequests();
    fireEvent.change(screen.getByLabelText("Aula"), {
      target: { value: "Aula Fermi" },
    });
    expect(cards()).toHaveLength(1);
    expect(cards()[0].textContent).toContain("Prof. Bianchi");
    expect(countText()).toContain("1");
  });

  it("searches the concatenated text fields, ignoring case", async () => {
    renderPage();
    await showAllRequests();
    const search = screen.getByRole("searchbox", { name: "Ricerca testuale" });
    fireEvent.change(search, { target: { value: "rOsSi 100001" } });
    expect(cards()).toHaveLength(1);
    expect(cards()[0].textContent).toContain("Prof. Rossi");

    fireEvent.change(search, { target: { value: "mAnUtEnZiOnE" } });
    expect(cards()).toHaveLength(1);
    expect(cards()[0].textContent).toContain("Prof. Verdi");

    fireEvent.change(search, { target: { value: "In AtTeSa" } });
    expect(cards()).toHaveLength(2);
  });

  it("sorts by date and start time in both directions", async () => {
    renderPage();
    await showAllRequests();
    expect(cards()[0].textContent).toContain("Prof. Rossi");
    expect(cards()[1].textContent).toContain("Prof. Neri");

    fireEvent.change(screen.getByLabelText("Ordina per data"), {
      target: { value: "desc" },
    });
    expect(cards()[0].textContent).toContain("Prof. Verdi");
    expect(cards()[1].textContent).toContain("Prof. Bianchi");
    expect(cards()[2].textContent).toContain("Prof. Neri");
    expect(cards()[3].textContent).toContain("Prof. Rossi");
  });

  it("combines the status tab, date, classroom and text search", async () => {
    renderPage();
    await showAllRequests();
    fireEvent.change(screen.getByLabelText("Data"), {
      target: { value: "2026-12-10" },
    });
    fireEvent.change(screen.getByLabelText("Aula"), {
      target: { value: "Aula Turing" },
    });
    fireEvent.change(screen.getByRole("searchbox", { name: "Ricerca testuale" }), {
      target: { value: "Rossi" },
    });
    fireEvent.click(screen.getByRole("tab", { name: "Richieste in attesa" }));
    await waitFor(() => {
      expect(getPendingBookingRequests).toHaveBeenCalled();
      expect(cards()).toHaveLength(1);
    });
    expect(cards()[0].textContent).toContain("Prof. Rossi");
    expect(countText()).toContain("1");
  });

  it("updates the count and empty state when no request matches", async () => {
    renderPage();
    await showAllRequests();
    fireEvent.change(screen.getByRole("searchbox", { name: "Ricerca testuale" }), {
      target: { value: "docente inesistente" },
    });
    expect(cards()).toHaveLength(0);
    expect(countText()).toContain("0");
    expect(screen.getByText("Nessuna richiesta corrisponde ai filtri applicati.")).toBeTruthy();
  });

  it("resets all filters and returns to all booking requests", async () => {
    renderPage();
    await waitFor(() => expect(cards()).toHaveLength(2));
    fireEvent.change(screen.getByLabelText("Data"), {
      target: { value: "2026-12-10" },
    });
    fireEvent.change(screen.getByRole("searchbox", { name: "Ricerca testuale" }), {
      target: { value: "Rossi" },
    });
    fireEvent.change(screen.getByLabelText("Ordina per data"), {
      target: { value: "desc" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Azzera filtri" }));
    await waitFor(() => expect(cards()).toHaveLength(4));
    expect(screen.getByLabelText("Data").value).toBe("");
    expect(screen.getByRole("searchbox", { name: "Ricerca testuale" }).value).toBe("");
    expect(screen.getByLabelText("Aula").value).toBe("");
    expect(screen.getByLabelText("Ordina per data").value).toBe("asc");
    expect(countText()).toContain("4");
  });

  it("preserves approval functionality and updates the count", async () => {
    renderPage();
    await waitFor(() => expect(cards()).toHaveLength(2));
    fireEvent.click(within(cards()[0]).getByRole("button", { name: "Approva" }));
    await waitFor(() => expect(approveBookingRequest).toHaveBeenCalledWith("req-1"));
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(countText()).toContain("1");
  });

  it("does not query bookings for an admin without a department", async () => {
    renderPage({ ...adminSession, profile: { role: "ADMIN", department: null } });
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent", "Dipartimento amministratore non assegnato."
    );
    expect(getPendingBookingRequests).not.toHaveBeenCalled();
  });
});
