import { useEffect, useState } from "react";
import { useAuth } from "../../contexts/useAuth";
import {
  getProfessorBookingRequests,
  cancelBookingRequest,
  rescheduleBookingRequest,
  isFutureBooking,
} from "../../services/bookingService";
import "./ProfessorBookingList.css";

function getTomorrowDateString() {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  return tomorrow.toISOString().split("T")[0];
}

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

export default function ProfessorBookingList() {
  const { user } = useAuth();
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [confirmingCancelId, setConfirmingCancelId] = useState(null);
  const [processingCancelId, setProcessingCancelId] = useState(null);
  const [cancelFeedback, setCancelFeedback] = useState(null);
  const [reschedulingId, setReschedulingId] = useState(null);
  const [rescheduleForm, setRescheduleForm] = useState({
    date: "",
    startTime: "",
    endTime: "",
  });
  const [processingRescheduleId, setProcessingRescheduleId] = useState(null);
  const [rescheduleError, setRescheduleError] = useState("");

  const minRescheduleDate = getTomorrowDateString();
  const reschedulingRequest =
    requests.find((request) => request.id === reschedulingId) || null;

  useEffect(() => {
    let isMounted = true;

    async function loadRequests() {
      if (!user?.uid) {
        setLoading(false);
        return;
      }

      try {
        setLoading(true);
        setError(null);
        const data = await getProfessorBookingRequests(user.uid);
        if (isMounted) {
          setRequests(data);
        }
      } catch (err) {
        if (isMounted) {
          setError("Impossibile caricare le tue richieste di prenotazione.");
          console.error("Errore nel caricamento delle richieste:", err);
        }
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    }

    loadRequests();

    return () => {
      isMounted = false;
    };
  }, [user?.uid]);

  useEffect(() => {
    if (!cancelFeedback) return undefined;
    const timeoutId = setTimeout(() => {
      setCancelFeedback(null);
    }, 5000);
    return () => clearTimeout(timeoutId);
  }, [cancelFeedback]);

  async function handleConfirmCancel(requestId) {
    try {
      setProcessingCancelId(requestId);
      setCancelFeedback(null);
      await cancelBookingRequest(requestId, user?.uid);
      setRequests((prev) => prev.filter((r) => r.id !== requestId));
      setConfirmingCancelId(null);
      setCancelFeedback({
        type: "success",
        message: "Richiesta di prenotazione cancellata con successo.",
      });
    } catch (err) {
      setCancelFeedback({
        type: "error",
        message:
          err.message || "Impossibile cancellare la richiesta di prenotazione.",
      });
    } finally {
      setProcessingCancelId(null);
    }
  }

  function handleStartReschedule(request) {
    setConfirmingCancelId(null);
    setCancelFeedback(null);
    setRescheduleError("");
    setReschedulingId(request.id);
    setRescheduleForm({
      date: request.date || "",
      startTime: request.startTime || "",
      endTime: request.endTime || "",
    });
  }

  function handleCloseRescheduleModal() {
    if (processingRescheduleId !== null) return;
    setReschedulingId(null);
    setRescheduleError("");
  }

  async function handleConfirmReschedule(event, requestId) {
    event.preventDefault();
    try {
      setProcessingRescheduleId(requestId);
      setRescheduleError("");
      const updated = await rescheduleBookingRequest(
        requestId,
        rescheduleForm,
        user?.uid
      );
      setRequests((prev) =>
        prev.map((r) => (r.id === requestId ? { ...r, ...updated } : r))
      );
      setReschedulingId(null);
      setCancelFeedback({
        type: "success",
        message:
          "Modifica inviata con successo! La prenotazione è tornata in attesa di approvazione.",
      });
    } catch (err) {
      setRescheduleError(
        err.message || "Impossibile modificare la data o l'orario della prenotazione."
      );
    } finally {
      setProcessingRescheduleId(null);
    }
  }

  return (
    <div className="ur-professor-bookings-section">
      <div className="ur-professor-bookings-header">
        <h2>Le Mie Richieste di Prenotazione</h2>
        <p className="ur-professor-bookings-subtitle">
          Consulta lo stato delle tue richieste di assegnazione aula.
        </p>
      </div>

      {loading && (
        <div className="ur-loading-state" role="status" aria-live="polite">
          <div className="ur-loader" aria-hidden="true" />
          <span>Caricamento delle tue richieste in corso...</span>
        </div>
      )}

      {error && !loading && (
        <div className="ur-message ur-message-error" role="alert">
          {error}
        </div>
      )}

      {cancelFeedback && (
        <div className="ur-toast-container">
          <div
            className={`ur-message ur-toast ${
              cancelFeedback.type === "success"
                ? "ur-message-success"
                : "ur-message-error"
            }`}
            role="alert"
          >
            <span>{cancelFeedback.message}</span>
            <button
              type="button"
              className="ur-toast-close"
              aria-label="Chiudi notifica"
              onClick={() => setCancelFeedback(null)}
            >
              ×
            </button>
          </div>
        </div>
      )}

      {!loading && !error && requests.length === 0 && (
        <div className="ur-empty-state">
          <p>Non hai ancora inviato nessuna richiesta di prenotazione.</p>
        </div>
      )}

      {!loading && !error && requests.length > 0 && (
        <ul className="ur-requests-list" aria-label="Elenco delle mie richieste">
          {requests.map((request) => {
            const statusKey = request.status?.toUpperCase() || "PENDING";
            const statusLabel = STATUS_LABELS[statusKey] || request.status;
            const badgeClass = STATUS_CLASSES[statusKey] || "ur-badge-pending";
            const canCancel =
              (statusKey === "PENDING" || statusKey === "APPROVED") &&
              isFutureBooking(request);
            const canReschedule =
              statusKey === "APPROVED" && isFutureBooking(request);

            return (
              <li key={request.id} className="ur-request-card">
                <div className="ur-request-card-header">
                  <span className="ur-request-classroom">
                    {request.classroom}
                  </span>
                  <span className={`ur-badge ${badgeClass}`}>
                    {statusLabel}
                  </span>
                </div>

                <div className="ur-request-details">
                  <div className="ur-detail-row">
                    <span className="ur-detail-label">Data:</span>
                    <span className="ur-detail-value">{request.date}</span>
                  </div>

                  <div className="ur-detail-row">
                    <span className="ur-detail-label">Orario:</span>
                    <span className="ur-detail-value">
                      {request.startTime} - {request.endTime}
                    </span>
                  </div>

                  <div className="ur-detail-row">
                    <span className="ur-detail-label">Stato:</span>
                    <span className="ur-detail-value">{statusLabel}</span>
                  </div>

                  {(statusKey === "REJECTED" ||
                    (statusKey === "CANCELLED" && request.reason)) && (
                    <div className="ur-detail-row ur-rejection-detail">
                      <span className="ur-detail-label">
                        {statusKey === "CANCELLED"
                          ? "Motivazione annullamento:"
                          : "Motivazione rifiuto:"}
                      </span>

                      <span
                        className="ur-detail-value ur-rejection-text"
                        tabIndex={0}
                      >
                        {request.reason}
                      </span>
                    </div>
                  )}
                </div>

                {(canCancel || canReschedule) && (
                  <div className="ur-cancel-section">
                    {confirmingCancelId === request.id ? (
                      <div
                        className="ur-cancel-confirm-box"
                        role="alertdialog"
                        aria-labelledby={`confirm-title-${request.id}`}
                      >
                        <p
                          id={`confirm-title-${request.id}`}
                          className="ur-cancel-confirm-text"
                        >
                          Sei sicuro di voler cancellare questa richiesta di prenotazione? (Sì / No)
                        </p>
                        <div className="ur-cancel-confirm-actions">
                          <button
                            type="button"
                            className="ur-btn-confirm-delete"
                            disabled={processingCancelId === request.id}
                            onClick={() => handleConfirmCancel(request.id)}
                          >
                            {processingCancelId === request.id
                              ? "Cancellazione..."
                              : "Sì"}
                          </button>
                          <button
                            type="button"
                            className="ur-btn-dismiss-cancel"
                            disabled={processingCancelId === request.id}
                            onClick={() => {
                              setConfirmingCancelId(null);
                              setCancelFeedback(null);
                            }}
                          >
                            No
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="ur-card-actions">
                        {canReschedule && (
                          <button
                            type="button"
                            className="ur-btn-reschedule-request"
                            disabled={
                              processingCancelId !== null ||
                              processingRescheduleId !== null
                            }
                            onClick={() => handleStartReschedule(request)}
                          >
                            Modifica data/orario
                          </button>
                        )}
                        {canCancel && (
                          <button
                            type="button"
                            className="ur-btn-cancel-request"
                            disabled={
                              processingCancelId !== null ||
                              processingRescheduleId !== null
                            }
                            onClick={() => {
                              setConfirmingCancelId(request.id);
                              setReschedulingId(null);
                              setRescheduleError("");
                              setCancelFeedback(null);
                            }}
                          >
                            Cancella prenotazione
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {reschedulingRequest && (
        <div
          className="ur-modal-backdrop"
          onClick={handleCloseRescheduleModal}
        >
          <div
            className="ur-modal-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="reschedule-modal-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="ur-modal-header">
              <h3 id="reschedule-modal-title">Modifica data/orario</h3>
              <p className="ur-modal-subtitle">
                {reschedulingRequest.classroom} · {reschedulingRequest.date} (
                {reschedulingRequest.startTime} - {reschedulingRequest.endTime})
              </p>
            </div>

            {rescheduleError && (
              <div
                className="ur-message ur-message-error ur-modal-error"
                role="alert"
              >
                {rescheduleError}
              </div>
            )}

            <form
              className="ur-reschedule-form"
              onSubmit={(event) =>
                handleConfirmReschedule(event, reschedulingRequest.id)
              }
            >
              <div className="ur-reschedule-fields">
                <div className="ur-reschedule-field">
                  <label htmlFor={`reschedule-date-${reschedulingRequest.id}`}>
                    Nuova data
                  </label>
                  <input
                    id={`reschedule-date-${reschedulingRequest.id}`}
                    type="date"
                    min={minRescheduleDate}
                    required
                    value={rescheduleForm.date}
                    onChange={(event) =>
                      setRescheduleForm((prev) => ({
                        ...prev,
                        date: event.target.value,
                      }))
                    }
                  />
                </div>

                <div className="ur-reschedule-field">
                  <label htmlFor={`reschedule-start-${reschedulingRequest.id}`}>
                    Nuova ora inizio
                  </label>
                  <input
                    id={`reschedule-start-${reschedulingRequest.id}`}
                    type="time"
                    required
                    value={rescheduleForm.startTime}
                    onChange={(event) =>
                      setRescheduleForm((prev) => ({
                        ...prev,
                        startTime: event.target.value,
                      }))
                    }
                  />
                </div>

                <div className="ur-reschedule-field">
                  <label htmlFor={`reschedule-end-${reschedulingRequest.id}`}>
                    Nuova ora fine
                  </label>
                  <input
                    id={`reschedule-end-${reschedulingRequest.id}`}
                    type="time"
                    required
                    value={rescheduleForm.endTime}
                    onChange={(event) =>
                      setRescheduleForm((prev) => ({
                        ...prev,
                        endTime: event.target.value,
                      }))
                    }
                  />
                </div>
              </div>

              <div className="ur-reschedule-actions">
                <button
                  type="submit"
                  className="ur-btn-save-reschedule"
                  disabled={processingRescheduleId === reschedulingRequest.id}
                >
                  {processingRescheduleId === reschedulingRequest.id
                    ? "Salvataggio..."
                    : "Salva modifica"}
                </button>
                <button
                  type="button"
                  className="ur-btn-dismiss-cancel"
                  disabled={processingRescheduleId === reschedulingRequest.id}
                  onClick={handleCloseRescheduleModal}
                >
                  Annulla
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

