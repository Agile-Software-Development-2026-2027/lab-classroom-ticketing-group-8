import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "../contexts/useAuth";
import { getAssignedDepartmentId } from "../services/userService";
import {
  getPendingBookingRequests,
  getDepartmentBookingRequests,
  approveBookingRequest,
  rejectBookingRequest,
  isBookingOverlapping,
  AUTO_REJECT_REASON_CONFLICT,
} from "../services/bookingService";
import BulkClassroomCancellation from "../components/booking/BulkClassroomCancellation";
import "./BookingRequests.css";
import "./BookingRequestsFilters.css";

const STATUS_LABELS = {
  PENDING: "In attesa",
  APPROVED: "Approvata",
  REJECTED: "Rifiutata",
  CANCELLED: "Annullata",
};

const STATUS_CLASSES = {
  PENDING: "ur-badge-pending",
  APPROVED: "ur-badge-approved",
  REJECTED: "ur-badge-rejected",
  CANCELLED: "ur-badge-cancelled",
};

const FILTER_OPTIONS = [
  { id: "PENDING", label: "Richieste in attesa" },
  { id: "ALL", label: "Tutte le richieste" },
  { id: "APPROVED", label: "Approvate" },
  { id: "REJECTED", label: "Rifiutate" },
  { id: "CANCELLED", label: "Annullate" },
];

function requestSearchText(request) {
  const fields = Object.values(request).filter((value) => typeof value === "string");
  fields.push(STATUS_LABELS[request.status] || "");
  return fields.join(" ").toLocaleLowerCase("it-IT");
}
function compareBookings(a, b) {
  return (
    String(a.date || "").localeCompare(String(b.date || "")) ||
    String(a.startTime || "").localeCompare(String(b.startTime || "")) ||
    String(a.id || "").localeCompare(String(b.id || ""))
  );
}

export default function BookingRequests() {
  const { profile } = useAuth();
  const departmentId = getAssignedDepartmentId(profile);
  const role = profile?.role;
  const [requests, setRequests] = useState([]);
  const [statusFilter, setStatusFilter] = useState("PENDING");
  const [dateFilter, setDateFilter] = useState("");
  const [classroomFilter, setClassroomFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortOrder, setSortOrder] = useState("asc");
  const [loading, setLoading] = useState(true);
  const [processingRequestId, setProcessingRequestId] = useState(null);
  const [requestToRejectId, setRequestToRejectId] = useState(null);
  const [rejectionReason, setRejectionReason] = useState("");
  const [rejectionError, setRejectionError] = useState(null);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(null);
  const [showBulkCancellation, setShowBulkCancellation] = useState(false);

  const loadRequests = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      setRequests([]);

      if (role !== "ADMIN" || !departmentId) {
        throw new Error("Dipartimento amministratore non assegnato.");
      }

      let data;
      if (
        statusFilter === "PENDING" &&
        typeof getPendingBookingRequests === "function"
      ) {
        data = await getPendingBookingRequests(departmentId);
      } else if (typeof getDepartmentBookingRequests === "function") {
        data = await getDepartmentBookingRequests(departmentId, statusFilter);
      } else {
        data = [];
      }

      return data;
    } catch (err) {
      setError(err.message || "Impossibile caricare le richieste.");
      return null;
    } finally {
      setLoading(false);
    }
  }, [departmentId, role, statusFilter]);

  useEffect(() => {
    let isMounted = true;

    async function fetchInitial() {
      const data = await loadRequests();
      if (isMounted && data) {
        setRequests(data);
      }
    }

    fetchInitial();

    return () => {
      isMounted = false;
    };
  }, [loadRequests]);

  async function handleBulkCancellationCompleted(result) {
    setShowBulkCancellation(false);
    const refreshed = await loadRequests();
    if (refreshed) {
      setRequests(refreshed);
    }

    const cancelledCount = result?.cancelledBookings?.length || 0;
    const failedCount = result?.failedBookings?.length || 0;
    const notifiedCount = result?.notifiedProfessors?.length || 0;
    const failedNotifCount = result?.failedNotifications?.length || 0;

    if (cancelledCount > 0) {
      let successMsg = `Annullate ${cancelledCount} ${
        cancelledCount === 1 ? "prenotazione" : "prenotazioni"
      }. Notifiche inviate a ${notifiedCount} ${
        notifiedCount === 1 ? "docente" : "docenti"
      }.`;
      if (failedNotifCount > 0) {
        successMsg += ` (${failedNotifCount} ${
          failedNotifCount === 1
            ? "notifica email non inviata"
            : "notifiche email non inviate"
        }).`;
      }
      setSuccess(successMsg);
    } else if (failedCount === 0) {
      setSuccess("Nessuna prenotazione attiva da annullare.");
    }

    if (failedCount > 0) {
      setError(
        `${failedCount} ${
          failedCount === 1
            ? "prenotazione non è stata annullata"
            : "prenotazioni non sono state annullate"
        } a causa di un errore e non sono state incluse nelle notifiche.`
      );
    }
  }


  const availableClassrooms = useMemo(() => {
    const names = new Set(requests.map((request) => request.classroom).filter(Boolean));
    if (classroomFilter) names.add(classroomFilter);
    return [...names].sort((a, b) => a.localeCompare(b, "it-IT"));
  }, [requests, classroomFilter]);

  const visibleRequests = useMemo(() => {
    const needle = searchQuery.trim().toLocaleLowerCase("it-IT");

    return requests
      .filter((request) => !dateFilter || request.date === dateFilter)
      .filter((request) => !classroomFilter || request.classroom === classroomFilter)
      .filter((request) => !needle || requestSearchText(request).includes(needle))
      .sort((a, b) => sortOrder === "desc" ? -compareBookings(a, b) : compareBookings(a, b));
  }, [requests, dateFilter, classroomFilter, searchQuery, sortOrder]);

  const hasLocalFilters = Boolean(dateFilter || classroomFilter || searchQuery.trim());

  function resetFilters() {
    setStatusFilter("ALL");
    setDateFilter("");
    setClassroomFilter("");
    setSearchQuery("");
    setSortOrder("asc");
  }

  async function handleBookingAction(requestId, action, reason) {
    try {
      setProcessingRequestId(requestId);
      setError(null);
      setRejectionError(null);
      setSuccess(null);

      if (action === "approve") {
        await approveBookingRequest(requestId);
      } else {
        await rejectBookingRequest(requestId, reason);
        setRequestToRejectId(null);
      }

      setRequests((currentRequests) => {
        if (action === "approve") {
          const approved = currentRequests.find((request) => request.id === requestId);
          if (statusFilter === "PENDING") {
            return currentRequests.filter(
              (request) =>
                request.id !== requestId &&
                !(approved && isBookingOverlapping(approved, request))
            );
          } else {
            return currentRequests.map((request) => {
              if (request.id === requestId) {
                return { ...request, status: "APPROVED" };
              }
              if (
                request.status === "PENDING" &&
                approved &&
                isBookingOverlapping(approved, request)
              ) {
                return {
                  ...request,
                  status: "REJECTED",
                  rejectionReason: AUTO_REJECT_REASON_CONFLICT,
                };
              }
              return request;
            });
          }
        } else {
          return statusFilter === "PENDING"
            ? currentRequests.filter((request) => request.id !== requestId)
            : currentRequests.map((request) =>
                request.id === requestId
                  ? {
                      ...request,
                      status: "REJECTED",
                      rejectionReason: reason,
                    }
                  : request
              );
        }
      });

      setSuccess(
        action === "approve"
          ? "Richiesta approvata con successo."
          : "Richiesta rifiutata con successo."
      );
    } catch (err) {
      const message = err.message || "Impossibile modificare la richiesta. Riprova.";
      if (action === "reject") {
        setRejectionError(message);
      } else {
        setError(message);
      }
    } finally {
      setProcessingRequestId(null);
    }
  }

  const conflictingRequestIds = new Set();
  const pendingRequests = requests.filter((r) => r.status === "PENDING");
  for (let i = 0; i < pendingRequests.length; i++) {
    for (let j = i + 1; j < pendingRequests.length; j++) {
      if (isBookingOverlapping(pendingRequests[i], pendingRequests[j])) {
        conflictingRequestIds.add(pendingRequests[i].id);
        conflictingRequestIds.add(pendingRequests[j].id);
      }
    }
  }

  return (
    <div className="ur-booking-container">
      <header className="ur-booking-header">
        <div className="ur-booking-header-row">
          <div>
            <h1>Richieste di Prenotazione</h1>
            <p className="ur-booking-subtitle">
              Elenco delle richieste di prenotazione aule per il tuo dipartimento.
            </p>
          </div>
          {profile?.role === "ADMIN" && departmentId && (
            <button
              type="button"
              className="ur-button ur-button-reject"
              onClick={() => {
                setShowBulkCancellation((prev) => !prev);
                setError(null);
                setSuccess(null);
              }}
            >
              {showBulkCancellation
                ? "Chiudi annullamento per aula"
                : "Annulla prenotazioni per aula"}
            </button>
          )}
        </div>
      </header>

      {showBulkCancellation && departmentId && (
        <BulkClassroomCancellation
          departmentId={departmentId}
          onCompleted={handleBulkCancellationCompleted}
        />
      )}

      <div className="ur-filter-tabs" role="tablist" aria-label="Filtra richieste per stato">
        {FILTER_OPTIONS.map((filter) => (
          <button
            key={filter.id}
            type="button"
            role="tab"
            aria-selected={statusFilter === filter.id}
            className={`ur-filter-tab ${statusFilter === filter.id ? "active" : ""}`}
            onClick={() => {
              setStatusFilter(filter.id);
              setError(null);
              setSuccess(null);
              setRequestToRejectId(null);
            }}
          >
            {filter.label}
          </button>
        ))}
      </div>

      <section className="ur-advanced-filters" aria-label="Filtri avanzati prenotazioni">
        <div className="ur-advanced-filters-grid">
          <label className="ur-advanced-filter-field" htmlFor="ur-booking-date-filter">
            <span>Data</span>
            <input
              id="ur-booking-date-filter"
              type="date"
              value={dateFilter}
              onChange={(event) => setDateFilter(event.target.value)}
            />
          </label>

          <label className="ur-advanced-filter-field" htmlFor="ur-booking-classroom-filter">
            <span>Aula</span>
            <select
              id="ur-booking-classroom-filter"
              value={classroomFilter}
              onChange={(event) => setClassroomFilter(event.target.value)}
            >
              <option value="">Tutte le aule</option>
              {availableClassrooms.map((classroom) => (
                <option key={classroom} value={classroom}>{classroom}</option>
              ))}
            </select>
          </label>

          <label className="ur-advanced-filter-field ur-advanced-filter-search" htmlFor="ur-booking-search">
            <span>Ricerca testuale</span>
            <input
              id="ur-booking-search"
              type="search"
              placeholder="Cerca docente, aula, matricola, motivo..."
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
            />
          </label>

          <label className="ur-advanced-filter-field" htmlFor="ur-booking-sort">
            <span>Ordina per data</span>
            <select
              id="ur-booking-sort"
              value={sortOrder}
              onChange={(event) => setSortOrder(event.target.value)}
            >
              <option value="asc">Meno recenti prima</option>
              <option value="desc">Più recenti prima</option>
            </select>
          </label>
        </div>
        <div className="ur-advanced-filters-footer">
          {!loading && !error && (
            <p className="ur-filter-count" aria-live="polite">
              Richieste visualizzate: <strong>{visibleRequests.length}</strong>
            </p>
          )}
          <button type="button" className="ur-filter-reset" onClick={resetFilters}>
            Azzera filtri
          </button>
        </div>
      </section>

      {loading && (
        <div className="ur-loading-state" role="status" aria-live="polite">
          <div className="ur-loader" aria-hidden="true" />
          <span>Caricamento delle richieste in corso...</span>
        </div>
      )}

      {error && !loading && (
        <div className="ur-message ur-message-error" role="alert">{error}</div>
      )}

      {success && (
        <div className="ur-message ur-message-success" role="status">{success}</div>
      )}

      {!loading && !error && visibleRequests.length === 0 && (
        <div className="ur-empty-state">
          <p>
            {requests.length > 0 && hasLocalFilters
              ? "Nessuna richiesta corrisponde ai filtri applicati."
              : statusFilter === "PENDING"
                ? "Nessuna richiesta di prenotazione in attesa."
                : statusFilter === "APPROVED"
                  ? "Nessuna richiesta di prenotazione approvata."
                  : statusFilter === "REJECTED"
                    ? "Nessuna richiesta di prenotazione rifiutata."
                    : statusFilter === "CANCELLED"
                      ? "Nessuna richiesta di prenotazione annullata."
                      : "Nessuna richiesta di prenotazione trovata."}
          </p>
        </div>
      )}

      {!loading && !error && visibleRequests.length > 0 && (
        <ul
          className="ur-requests-list"
          aria-label={statusFilter === "PENDING" ? "Elenco richieste pendenti" : "Elenco richieste di prenotazione"}
        >
          {visibleRequests.map((request) => {
            const isPending = request.status === "PENDING";
            const statusKey = request.status?.toUpperCase() || "PENDING";
            const statusLabel = STATUS_LABELS[statusKey] || request.status;
            const badgeClass = STATUS_CLASSES[statusKey] || "ur-badge-pending";

            return (
              <li key={request.id} className="ur-request-card">
                <div className="ur-request-card-header">
                  <span className="ur-request-classroom">{request.classroom}</span>
                  <div className="ur-badge-group">
                    {isPending && conflictingRequestIds.has(request.id) && (
                      <span className="ur-badge ur-badge-conflict">Conflitto orario</span>
                    )}
                    <span className={`ur-badge ${badgeClass}`}>{statusLabel}</span>
                  </div>
                </div>

                {isPending && conflictingRequestIds.has(request.id) && (
                  <div className="ur-conflict-notice" role="note">
                    Attenzione: questa richiesta si sovrappone a un'altra richiesta in attesa per la stessa aula.
                  </div>
                )}

                <div className="ur-request-details">
                  <div className="ur-detail-row">
                    <span className="ur-detail-label">Docente:</span>
                    <span className="ur-detail-value">{request.professorName}</span>
                  </div>
                  <div className="ur-detail-row">
                    <span className="ur-detail-label">Matricola:</span>
                    <span className="ur-detail-value">{request.professorUniversityId}</span>
                  </div>
                  <div className="ur-detail-row">
                    <span className="ur-detail-label">Data:</span>
                    <span className="ur-detail-value">{request.date}</span>
                  </div>
                  <div className="ur-detail-row">
                    <span className="ur-detail-label">Orario:</span>
                    <span className="ur-detail-value">{request.startTime} - {request.endTime}</span>
                  </div>
                  {request.status === "REJECTED" && request.rejectionReason && (
                    <div className="ur-detail-row ur-rejection-detail">
                      <span className="ur-detail-label">Motivazione rifiuto:</span>
                      <span className="ur-detail-value ur-rejection-text">{request.rejectionReason}</span>
                    </div>
                  )}
                  {request.status === "CANCELLED" &&
                    request.cancellationReason && (
                      <div className="ur-detail-row ur-rejection-detail">
                        <span className="ur-detail-label">
                          Motivazione annullamento:
                        </span>
                        <span className="ur-detail-value ur-rejection-text">
                          {request.cancellationReason}
                        </span>
                      </div>
                    )}
                </div>

                {isPending && (
                  <div className="ur-request-actions">
                    <button
                      type="button"
                      className="ur-button ur-button-approve"
                      disabled={processingRequestId !== null}
                      onClick={() => handleBookingAction(request.id, "approve")}
                    >
                      {processingRequestId === request.id ? "Elaborazione..." : "Approva"}
                    </button>
                    <button
                      type="button"
                      className="ur-button ur-button-reject"
                      disabled={processingRequestId !== null || requestToRejectId === request.id}
                      onClick={() => {
                        setRequestToRejectId(request.id);
                        setRejectionReason("");
                        setRejectionError(null);
                      }}
                    >
                      {processingRequestId === request.id ? "Elaborazione..." : "Rifiuta"}
                    </button>
                  </div>
                )}

                {requestToRejectId === request.id && (
                  <form
                    className="ur-rejection-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      handleBookingAction(request.id, "reject", rejectionReason);
                    }}
                  >
                    <fieldset disabled={processingRequestId !== null}>
                      <label>
                        Motivazione del rifiuto
                        <textarea
                          value={rejectionReason}
                          onChange={(event) => {
                            setRejectionReason(event.target.value);
                            setRejectionError(null);
                          }}
                          maxLength={500}
                          aria-describedby={`rejection-counter-${request.id}`}
                          required
                        />
                      </label>

                      <p id={`rejection-counter-${request.id}`} className="ur-rejection-counter">
                        {rejectionReason.length}/500 caratteri
                      </p>
                      {rejectionError && (
                        <p className="ur-message ur-message-error" role="alert">
                          {rejectionError}
                        </p>
                      )}

                      <div className="ur-request-actions">
                        <button
                          type="button"
                          className="ur-button ur-button-cancel"
                          onClick={() => setRequestToRejectId(null)}
                        >
                          Annulla
                        </button>
                        <button type="submit" className="ur-button ur-button-reject">
                          Conferma rifiuto
                        </button>
                      </div>
                    </fieldset>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
