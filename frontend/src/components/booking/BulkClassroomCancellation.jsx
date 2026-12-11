import { useEffect, useState } from "react";
import { getCalendarCatalog } from "../../services/calendarService";
import {
  getActiveClassroomBookings,
  bulkCancelClassroomBookings,
} from "../../services/bookingService";

export default function BulkClassroomCancellation({
  departmentId,
  onCompleted,
}) {
  const [classrooms, setClassrooms] = useState([]);
  const [loadingClassrooms, setLoadingClassrooms] = useState(true);
  const [selectedClassroomIds, setSelectedClassroomIds] = useState([]);
  const [activeBookings, setActiveBookings] = useState([]);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let isMounted = true;

    async function loadClassrooms() {
      try {
        setLoadingClassrooms(true);
        setError(null);
        const catalog =
          typeof getCalendarCatalog === "function"
            ? await getCalendarCatalog()
            : { classrooms: [] };

        const deptClassrooms = (catalog?.classrooms || [])
          .filter((classroom) => classroom.departmentId === departmentId)
          .sort((a, b) => (a.name || "").localeCompare(b.name || ""));

        if (isMounted) {
          setClassrooms(deptClassrooms);
        }
      } catch (err) {
        if (isMounted) {
          setError(
            err?.message || "Impossibile caricare le aule del dipartimento."
          );
        }
      } finally {
        if (isMounted) {
          setLoadingClassrooms(false);
        }
      }
    }

    loadClassrooms();

    return () => {
      isMounted = false;
    };
  }, [departmentId]);

  useEffect(() => {
    let isMounted = true;

    async function loadPreview() {
      if (selectedClassroomIds.length === 0) {
        setActiveBookings([]);
        setConfirming(false);
        return;
      }

      try {
        setLoadingPreview(true);
        setError(null);
        const preview =
          typeof getActiveClassroomBookings === "function"
            ? await getActiveClassroomBookings({
                departmentId,
                classroomIds: selectedClassroomIds,
              })
            : [];

        if (isMounted) {
          setActiveBookings(preview);
        }
      } catch (err) {
        if (isMounted) {
          setError(
            err?.message ||
              "Impossibile verificare le prenotazioni attive per le aule selezionate."
          );
          setActiveBookings([]);
        }
      } finally {
        if (isMounted) {
          setLoadingPreview(false);
        }
      }
    }

    loadPreview();

    return () => {
      isMounted = false;
    };
  }, [departmentId, selectedClassroomIds]);

  function toggleClassroom(classroomId) {
    setConfirming(false);
    setError(null);
    setSelectedClassroomIds((prev) =>
      prev.includes(classroomId)
        ? prev.filter((id) => id !== classroomId)
        : [...prev, classroomId]
    );
  }

  async function handleConfirmBulkCancel() {
    try {
      setSubmitting(true);
      setError(null);

      const result = await bulkCancelClassroomBookings({
        departmentId,
        classroomIds: selectedClassroomIds,
        reason,
      });

      setConfirming(false);
      setSelectedClassroomIds([]);
      setActiveBookings([]);
      setReason("");

      if (typeof onCompleted === "function") {
        await onCompleted(result);
      }
    } catch (err) {
      setError(
        err?.message || "Impossibile completare l'annullamento delle prenotazioni."
      );
      setConfirming(false);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      className="ur-bulk-cancel-panel"
      aria-labelledby="ur-bulk-cancel-heading"
    >
      <div className="ur-bulk-cancel-header">
        <div>
          <h2 id="ur-bulk-cancel-heading">
            Annullamento prenotazioni per aula
          </h2>
          <p className="ur-bulk-cancel-subtitle">
            Seleziona una o più aule non disponibili per annullare in blocco le
            prenotazioni attive e notificare via email i docenti coinvolti.
          </p>
        </div>
      </div>

      {error && (
        <div className="ur-message ur-message-error" role="alert">
          {error}
        </div>
      )}

      {loadingClassrooms ? (
        <div className="ur-loading-state" role="status" aria-live="polite">
          <div className="ur-loader" aria-hidden="true" />
          <span>Caricamento aule del dipartimento...</span>
        </div>
      ) : classrooms.length === 0 ? (
        <div className="ur-empty-state">
          <p>Nessuna aula trovata per il tuo dipartimento.</p>
        </div>
      ) : (
        <div className="ur-bulk-cancel-body">
          <fieldset
            className="ur-bulk-classroom-fieldset"
            disabled={submitting}
          >
            <legend>Seleziona le aule da annullare</legend>
            <div className="ur-bulk-classroom-grid">
              {classrooms.map((classroom) => {
                const labelText = classroom.cubo
                  ? `${classroom.name} (Cubo ${classroom.cubo})`
                  : classroom.name;
                const checked = selectedClassroomIds.includes(classroom.id);

                return (
                  <label
                    key={classroom.id}
                    className={`ur-bulk-classroom-option ${
                      checked ? "selected" : ""
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleClassroom(classroom.id)}
                    />
                    <span>{labelText}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          {selectedClassroomIds.length > 0 && (
            <div className="ur-bulk-preview" aria-live="polite">
              {loadingPreview ? (
                <p className="ur-bulk-preview-status">
                  Verifica prenotazioni attive in corso...
                </p>
              ) : activeBookings.length === 0 ? (
                <p className="ur-bulk-preview-empty">
                  Nessuna prenotazione attiva da annullare per le aule
                  selezionate.
                </p>
              ) : (
                <>
                  <p className="ur-bulk-preview-count">
                    Prenotazioni attive che verranno annullate:{" "}
                    <strong>{activeBookings.length}</strong>
                  </p>
                  <ul
                    className="ur-bulk-preview-list"
                    aria-label="Anteprima prenotazioni da annullare"
                  >
                    {activeBookings.map((booking) => (
                      <li key={booking.id} className="ur-bulk-preview-item">
                        <span>
                          <strong>{booking.classroomName}</strong> —{" "}
                          {booking.date} ({booking.startTime} -{" "}
                          {booking.endTime})
                        </span>
                        <span className="ur-bulk-preview-prof">
                          {booking.professorName} (
                          {booking.status === "APPROVED"
                            ? "Approvata"
                            : "In attesa"}
                          )
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}

          <div className="ur-bulk-reason-group">
            <label htmlFor="ur-bulk-cancel-reason">
              Motivazione dell&apos;annullamento (opzionale)
            </label>
            <textarea
              id="ur-bulk-cancel-reason"
              value={reason}
              maxLength={500}
              disabled={submitting}
              placeholder="Es. Aula temporaneamente inagibile per intervento straordinario."
              onChange={(event) => setReason(event.target.value)}
            />
            <p className="ur-rejection-counter">{reason.length}/500 caratteri</p>
          </div>

          {!confirming ? (
            <div className="ur-request-actions">
              <button
                type="button"
                className="ur-button ur-button-approve"
                disabled={
                  submitting ||
                  loadingPreview ||
                  selectedClassroomIds.length === 0 ||
                  activeBookings.length === 0
                }
                onClick={() => setConfirming(true)}
              >
                Annulla prenotazioni selezionate
              </button>
            </div>
          ) : (
            <div
              className="ur-bulk-confirm-box"
              role="alertdialog"
              aria-labelledby="ur-bulk-confirm-title"
            >
              <p id="ur-bulk-confirm-title" className="ur-bulk-confirm-text">
                Confermi l&apos;annullamento di{" "}
                <strong>{activeBookings.length}</strong>{" "}
                {activeBookings.length === 1
                  ? "prenotazione"
                  : "prenotazioni"}
                ? I docenti interessati riceveranno un&apos;email di notifica.
              </p>
              <div className="ur-request-actions">
                <button
                  type="button"
                  className="ur-button ur-button-cancel"
                  disabled={submitting}
                  onClick={() => setConfirming(false)}
                >
                  Indietro
                </button>
                <button
                  type="button"
                  className="ur-button ur-button-approve"
                  disabled={submitting}
                  onClick={handleConfirmBulkCancel}
                >
                  {submitting
                    ? "Annullamento in corso..."
                    : "Conferma annullamento"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
