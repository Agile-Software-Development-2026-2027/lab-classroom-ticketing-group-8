
import {
  collection,
  addDoc,
  Timestamp,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  runTransaction,
  serverTimestamp,
  deleteDoc,
  updateDoc,
} from "firebase/firestore";
import { db } from "../firebase/client";
import { sendEmailService, sendBulkCancellationEmail } from "./emailService";
import RejectionTemplate from "../data/RejectionTempate";
import AcceptanceTemplate from "../data/AcceptanceTemplate";
import CancellationTemplate from "../data/CancellationTemplate";

function formatTime(val) {
  if (!val) return "";
  if (typeof val === "string") return val;
  if (val && typeof val.toDate === "function") {
    return val.toDate().toLocaleTimeString("it-IT", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Europe/Rome",
    });
  }
  if (val instanceof Date) {
    return val.toLocaleTimeString("it-IT", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Europe/Rome",
    });
  }
  return String(val);
}

export function formatDateToDMY(dateStr) {
  if (!dateStr || typeof dateStr !== "string") return dateStr;
  const parts = dateStr.split("-");
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}-${parts[1]}-${parts[0]}`;
  }
  return dateStr;
}

function toMinutes(time) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function toRomeDate(date, time) {
  const [year, month, day] = date.split("-").map(Number);
  const [hours, minutes] = time.split(":").map(Number);
  const utcGuess = Date.UTC(year, month - 1, day, hours, minutes);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Rome",
    timeZoneName: "shortOffset",
  }).formatToParts(new Date(utcGuess));
  const zone = parts.find((part) => part.type === "timeZoneName")?.value;
  const match = /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/.exec(zone ?? "");
  if (!match) {
    throw new Error("Impossibile determinare il fuso orario.");
  }
  const direction = match[1] === "+" ? 1 : -1;
  const offsetMinutes = direction * (
    Number(match[2]) * 60 + Number(match[3] ?? 0)
  );
  return new Date(utcGuess - offsetMinutes * 60000);
}

export function addDaysToDate(dateStr, days) {
  const [year, month, day] = dateStr.split("-").map(Number);
  const utcDate = new Date(Date.UTC(year, month - 1, day + days));
  const nextYear = utcDate.getUTCFullYear();
  const nextMonth = String(utcDate.getUTCMonth() + 1).padStart(2, "0");
  const nextDay = String(utcDate.getUTCDate()).padStart(2, "0");
  return `${nextYear}-${nextMonth}-${nextDay}`;
}

export function isBookingOverlapping(bookingA, bookingB) {
  if (!bookingA || !bookingB) return false;

  if (bookingA.id && bookingB.id && bookingA.id === bookingB.id) {
    return false;
  }

  const classroomA =
    bookingA.classroom?.id ||
    (typeof bookingA.classroom === "string" ? bookingA.classroom : null);
  const classroomB =
    bookingB.classroom?.id ||
    (typeof bookingB.classroom === "string" ? bookingB.classroom : null);

  if (classroomA && classroomB && classroomA !== classroomB) {
    return false;
  }

  if (bookingA.date && bookingB.date && bookingA.date !== bookingB.date) {
    return false;
  }

  const rawStartA = bookingA.startsAt || bookingA.startTime;
  const rawEndA = bookingA.endsAt || bookingA.endTime;
  const rawStartB = bookingB.startsAt || bookingB.startTime;
  const rawEndB = bookingB.endsAt || bookingB.endTime;

  if (!rawStartA || !rawEndA || !rawStartB || !rawEndB) {
    return false;
  }

  const startA = toMinutes(formatTime(rawStartA));
  const endA = toMinutes(formatTime(rawEndA));
  const startB = toMinutes(formatTime(rawStartB));
  const endB = toMinutes(formatTime(rawEndB));

  return startA < endB && endA > startB;
}

export const AUTO_REJECT_REASON_CONFLICT =
  "Rifiutata automaticamente: aula già assegnata a un'altra prenotazione approvata.";

export const AUTO_REJECT_REASON_EXPIRED =
  "Rifiutata automaticamente: termine massimo per l'approvazione scaduto.";

async function updateBookingStatusToRejected(bookingRef, reason) {
  if (typeof updateDoc === "function") {
    await updateDoc(bookingRef, {
      status: "REJECTED",
      rejectionReason: reason,
    });
  } else if (typeof runTransaction === "function") {
    await runTransaction(db, async (transaction) => {
      transaction.update(bookingRef, {
        status: "REJECTED",
        rejectionReason: reason,
      });
    });
  }
}

export function getBookingExpirationTime(booking, config = {}) {
  if (!booking) return null;

  if (booking.expiresAt) {
    return typeof booking.expiresAt.toDate === "function"
      ? booking.expiresAt.toDate()
      : new Date(booking.expiresAt);
  }
  if (booking.expirationTime) {
    return typeof booking.expirationTime.toDate === "function"
      ? booking.expirationTime.toDate()
      : new Date(booking.expirationTime);
  }
  if (config.expirationTime) {
    return config.expirationTime instanceof Date
      ? config.expirationTime
      : new Date(config.expirationTime);
  }

  let startDate = null;
  if (booking.startsAt?.toDate) {
    startDate = booking.startsAt.toDate();
  } else if (booking.startsAt instanceof Date) {
    startDate = booking.startsAt;
  } else if (typeof booking.startsAt === "number") {
    startDate = new Date(booking.startsAt);
  } else if (booking.date && (booking.startsAt || booking.startTime)) {
    const timeStr = formatTime(booking.startsAt || booking.startTime);
    try {
      startDate = toRomeDate(booking.date, timeStr);
    } catch {
      startDate = new Date(`${booking.date}T${timeStr}:00`);
    }
  }

  if (!startDate) return null;

  if (config.leadTimeMinutes != null) {
    return new Date(startDate.getTime() - config.leadTimeMinutes * 60 * 1000);
  }
  if (config.leadTimeHours != null) {
    return new Date(startDate.getTime() - config.leadTimeHours * 3600 * 1000);
  }

  return startDate;
}

export function isBookingRequestExpired(booking, options = {}) {
  if (!booking) return false;

  const status = (booking.status || "PENDING").toUpperCase();
  if (status !== "PENDING") {
    return false;
  }

  const expirationDate = getBookingExpirationTime(booking, options);
  if (!expirationDate) return false;

  const nowMs =
    options.now instanceof Date
      ? options.now.getTime()
      : options.now
        ? new Date(options.now).getTime()
        : Date.now();

  return nowMs >= expirationDate.getTime();
}

export async function rejectOverlappingPendingRequests(
  approvedBooking,
  reason = AUTO_REJECT_REASON_CONFLICT
) {
  if (!approvedBooking) return [];

  const classroomRef =
    typeof approvedBooking.classroom === "string"
      ? doc(db, "classrooms", approvedBooking.classroom)
      : approvedBooking.classroom;

  if (!classroomRef) return [];

  const requestsColl = collection(db, "bookingRequest");
  const q = approvedBooking.date
    ? query(
      requestsColl,
      where("classroom", "==", classroomRef),
      where("date", "==", approvedBooking.date),
      where("status", "==", "PENDING")
    )
    : query(
      requestsColl,
      where("classroom", "==", classroomRef),
      where("status", "==", "PENDING")
    );

  const snapshot = await getDocs(q);
  const docs = snapshot?.docs || [];

  const rejectedRequests = [];

  for (const docSnap of docs) {
    if (docSnap.id === approvedBooking.id) continue;
    const data = typeof docSnap.data === "function" ? docSnap.data() : docSnap;

    // Requests already approved or rejected remain unchanged
    if ((data.status || "PENDING").toUpperCase() !== "PENDING") {
      continue;
    }

    const candidate = { id: docSnap.id, ...data };
    if (isBookingOverlapping(approvedBooking, candidate)) {
      const targetRef = doc(db, "bookingRequest", docSnap.id);
      await updateBookingStatusToRejected(targetRef, reason);

      rejectedRequests.push({
        id: docSnap.id,
        ...data,
        status: "REJECTED",
        rejectionReason: reason,
      });

      try {
        if (data.professor && typeof sendEmailService === "function") {
          const profSnap = await getDoc(
            typeof data.professor === "string"
              ? doc(db, "users", data.professor)
              : data.professor
          );
          const profData = profSnap?.exists?.() ? profSnap.data() : null;
          if (profData?.contactEmail) {
            const classroomName =
              approvedBooking.classroomName ||
              (typeof approvedBooking.classroom === "string"
                ? approvedBooking.classroom
                : approvedBooking.classroom?.id || "Aula");
            await sendEmailService(
              profData.contactEmail,
              import.meta.env?.VITE_EMAILJS_REJECTION_SUBJECT,
              RejectionTemplate(
                data.professorName || profData.displayName || "Docente",
                classroomName,
                data.date,
                formatTime(data.startsAt || data.startTime),
                formatTime(data.endsAt || data.endTime)
              )
            );
          }
        }
      } catch {
        // Notification email errors should not abort rejection
      }
    }
  }

  return rejectedRequests;
}

export async function autoRejectExpiredBookingRequests(options = {}) {
  const {
    departmentId,
    professorId,
    now = new Date(),
    reason = AUTO_REJECT_REASON_EXPIRED,
    ...config
  } = options;

  const requestsColl = collection(db, "bookingRequest");
  let q;

  if (departmentId) {
    const deptRef =
      typeof departmentId === "string"
        ? doc(db, "departments", departmentId)
        : departmentId;
    q = query(
      requestsColl,
      where("department", "==", deptRef),
      where("status", "==", "PENDING")
    );
  } else if (professorId) {
    const profRef =
      typeof professorId === "string"
        ? doc(db, "users", professorId)
        : professorId;
    q = query(
      requestsColl,
      where("professor", "==", profRef),
      where("status", "==", "PENDING")
    );
  } else {
    q = query(requestsColl, where("status", "==", "PENDING"));
  }

  const snapshot = await getDocs(q);
  const docs = snapshot?.docs || [];

  const rejectedRequests = [];

  for (const docSnap of docs) {
    const data = typeof docSnap.data === "function" ? docSnap.data() : docSnap;

    // Requests already approved or rejected remain unchanged
    if ((data.status || "PENDING").toUpperCase() !== "PENDING") {
      continue;
    }

    if (isBookingRequestExpired(data, { now, ...config })) {
      const targetRef = doc(db, "bookingRequest", docSnap.id);
      await updateBookingStatusToRejected(targetRef, reason);

      rejectedRequests.push({
        id: docSnap.id,
        ...data,
        status: "REJECTED",
        rejectionReason: reason,
      });

      try {
        if (data.professor && typeof sendEmailService === "function") {
          const profSnap = await getDoc(
            typeof data.professor === "string"
              ? doc(db, "users", data.professor)
              : data.professor
          );
          const profData = profSnap?.exists?.() ? profSnap.data() : null;
          if (profData?.contactEmail) {
            let classroomName = "Aula";
            if (data.classroom) {
              const cSnap = await getDoc(
                typeof data.classroom === "string"
                  ? doc(db, "classrooms", data.classroom)
                  : data.classroom
              );
              if (cSnap?.exists?.()) {
                classroomName = cSnap.data().name || classroomName;
              }
            }
            await sendEmailService(
              profData.contactEmail,
              import.meta.env?.VITE_EMAILJS_REJECTION_SUBJECT,
              RejectionTemplate(
                data.professorName || profData.displayName || "Docente",
                classroomName,
                data.date,
                formatTime(data.startsAt || data.startTime),
                formatTime(data.endsAt || data.endTime)
              )
            );
          }
        }
      } catch {
        // Ignore email errors
      }
    }
  }

  return rejectedRequests;
}

function formatSlot(booking) {
  const start = formatTime(booking?.startsAt || booking?.startTime);
  const end = formatTime(booking?.endsAt || booking?.endTime);
  return start && end ? `${start}-${end}` : "";
}

function getStartMinutes(booking) {
  const rawStart = booking?.startsAt || booking?.startTime;
  const formatted = formatTime(rawStart);
  return /^\d{1,2}:\d{2}$/.test(formatted)
    ? toMinutes(formatted)
    : Number.MAX_SAFE_INTEGER;
}

async function findOverlappingApprovedBookings({
  classroomRef,
  date,
  candidateBooking,
  excludeId = null,
}) {
  const requestsCollection = collection(db, "bookingRequest");
  const approvedQuery = date
    ? query(
      requestsCollection,
      where("status", "==", "APPROVED"),
      where("classroom", "==", classroomRef),
      where("date", "==", date)
    )
    : query(
      requestsCollection,
      where("status", "==", "APPROVED"),
      where("classroom", "==", classroomRef)
    );

  const approvedSnapshot = await getDocs(approvedQuery);
  const docs = approvedSnapshot?.docs || [];

  const conflicts = [];
  for (const docSnapshot of docs) {
    if (excludeId && docSnapshot.id === excludeId) continue;
    const approvedData = docSnapshot.data();
    if (
      isBookingOverlapping(candidateBooking, {
        id: docSnapshot.id,
        ...approvedData,
      })
    ) {
      conflicts.push({ id: docSnapshot.id, ...approvedData });
    }
  }

  return conflicts.sort((a, b) => getStartMinutes(a) - getStartMinutes(b));
}

export function validateBookingData(data) {
  if (!data) {
    throw new Error("I dati della richiesta sono obbligatori.");
  }
  const {
    date,
    startTime,
    endTime,
    classroomId,
    classroom,
    departmentId,
    department,
    professorId,
    professor,
  } = data;
  const resolvedClassroomId =
    classroomId || (typeof classroom === "string" ? classroom : classroom?.id);
  const resolvedDepartmentId =
    departmentId || (typeof department === "string" ? department : department?.id);
  const resolvedProfessorId =
    professorId || (typeof professor === "string" ? professor : professor?.id);
  if (!resolvedDepartmentId) {
    throw new Error("Il dipartimento è obbligatorio.");
  }
  if (!resolvedClassroomId) {
    throw new Error("L'aula o laboratorio è obbligatoria.");
  }
  if (!date || !startTime || !endTime || !resolvedProfessorId) {
    throw new Error("Tutti i campi obbligatori devono essere compilati.");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error("Formato data non valido.");
  }
  const bookingDate = new Date(`${date}T00:00:00`);
  if (
    Number.isNaN(bookingDate.getTime()) ||
    bookingDate.getFullYear() !== Number(date.slice(0, 4)) ||
    bookingDate.getMonth() + 1 !== Number(date.slice(5, 7)) ||
    bookingDate.getDate() !== Number(date.slice(8, 10))
  ) {
    throw new Error("Formato data non valido.");
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (bookingDate <= today) {
    throw new Error(
      "La richiesta deve essere inoltrata con almeno un giorno di preavviso."
    );
  }
  const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!timePattern.test(startTime) || !timePattern.test(endTime)) {
    throw new Error("Formato orario non valido.");
  }
  const start = toMinutes(startTime);
  const end = toMinutes(endTime);
  if (start >= end) {
    throw new Error(
      "L'orario di fine deve essere successivo all'orario di inizio."
    );
  }
  if (start < 510) {
    throw new Error("La prenotazione non può iniziare prima delle 08:30.");
  }
  if (start > 1110) {
    throw new Error("La prenotazione non può iniziare dopo le 18:30.");
  }
  if (end > 1170) {
    throw new Error("La prenotazione non può terminare dopo le 19:30.");
  }
  if (end - start < 60) {
    throw new Error("La prenotazione deve durare almeno un'ora.");
  }
}

export async function createBookingRequest(bookingData) {
  validateBookingData(bookingData);
  const {
    date,
    startTime,
    endTime,
    classroomId,
    classroom,
    departmentId,
    department,
    professorId,
    professor,
    professorName,
  } = bookingData;
  const resolvedClassroomId =
    classroomId || (typeof classroom === "string" ? classroom : classroom?.id);
  const resolvedDepartmentId =
    departmentId || (typeof department === "string" ? department : department?.id);
  const resolvedProfessorId =
    professorId || (typeof professor === "string" ? professor : professor?.id);

  const classroomRef = doc(db, "classrooms", resolvedClassroomId);

  const conflicts = await findOverlappingApprovedBookings({
    classroomRef,
    date,
    candidateBooking: {
      classroom: resolvedClassroomId,
      date,
      startTime,
      endTime,
    },
  });

  if (conflicts.length > 0) {
    const displayDate = formatDateToDMY(date);
    const occupiedSlots = [
      ...new Set(conflicts.map(formatSlot).filter(Boolean)),
    ];
    if (occupiedSlots.length > 0) {
      const slotLabel =
        occupiedSlots.length === 1
          ? `nella fascia oraria ${occupiedSlots[0]}`
          : `nelle fasce orarie ${occupiedSlots.join(", ")}`;
      throw new Error(
        `Richiesta rifiutata: l'aula è già prenotata il ${displayDate} ${slotLabel}.`
      );
    }
    throw new Error(
      `Richiesta rifiutata: l'aula è già prenotata il ${displayDate} nella fascia oraria richiesta.`
    );
  }

  const startsAt = Timestamp.fromDate(toRomeDate(date, startTime));
  const endsAt = Timestamp.fromDate(toRomeDate(date, endTime));
  const newBooking = {
    classroom: classroomRef,
    date,
    department: doc(db, "departments", resolvedDepartmentId),
    endsAt,
    professor: doc(db, "users", resolvedProfessorId),
    professorName: professorName || "Docente",
    startsAt,
    status: "PENDING",
  };
  const docRef = await addDoc(collection(db, "bookingRequest"), newBooking);
  return docRef.id;
}

export const MAX_RECURRING_WEEKS = 15;

function buildConflictRejectionReason(date, conflicts) {
  const occupiedSlots = [
    ...new Set(conflicts.map(formatSlot).filter(Boolean)),
  ];
  if (occupiedSlots.length > 0) {
    const slotLabel =
      occupiedSlots.length === 1
        ? `nella fascia oraria ${occupiedSlots[0]}`
        : `nelle fasce orarie ${occupiedSlots.join(", ")}`;
    return `Richiesta rifiutata automaticamente: l'aula è già prenotata il ${date} ${slotLabel}.`;
  }
  return `Richiesta rifiutata automaticamente: l'aula è già prenotata il ${date} nella fascia oraria richiesta.`;
}

export async function createRecurringBookingRequests(bookingData) {
  validateBookingData(bookingData);

  const rawWeeks = bookingData.repeatWeeks ?? 1;
  const repeatWeeks = Number(rawWeeks);
  if (
    !Number.isInteger(repeatWeeks) ||
    repeatWeeks < 1 ||
    repeatWeeks > MAX_RECURRING_WEEKS
  ) {
    throw new Error(
      `Il numero di settimane deve essere un intero compreso tra 1 e ${MAX_RECURRING_WEEKS}.`
    );
  }

  if (repeatWeeks === 1) {
    const id = await createBookingRequest(bookingData);
    return {
      createdIds: [id],
      pendingDates: [bookingData.date],
      rejectedDates: [],
    };
  }

  const {
    date,
    startTime,
    endTime,
    classroomId,
    classroom,
    departmentId,
    department,
    professorId,
    professor,
    professorName,
  } = bookingData;

  const resolvedClassroomId =
    classroomId || (typeof classroom === "string" ? classroom : classroom?.id);
  const resolvedDepartmentId =
    departmentId || (typeof department === "string" ? department : department?.id);
  const resolvedProfessorId =
    professorId || (typeof professor === "string" ? professor : professor?.id);

  const classroomRef = doc(db, "classrooms", resolvedClassroomId);
  const departmentRef = doc(db, "departments", resolvedDepartmentId);
  const professorRef = doc(db, "users", resolvedProfessorId);
  const requestsCollection = collection(db, "bookingRequest");

  const createdIds = [];
  const pendingDates = [];
  const rejectedDates = [];

  for (let weekIndex = 0; weekIndex < repeatWeeks; weekIndex++) {
    const occurrenceDate = addDaysToDate(date, weekIndex * 7);

    const conflicts = await findOverlappingApprovedBookings({
      classroomRef,
      date: occurrenceDate,
      candidateBooking: {
        classroom: resolvedClassroomId,
        date: occurrenceDate,
        startTime,
        endTime,
      },
    });

    const startsAt = Timestamp.fromDate(toRomeDate(occurrenceDate, startTime));
    const endsAt = Timestamp.fromDate(toRomeDate(occurrenceDate, endTime));

    const newBooking = {
      classroom: classroomRef,
      date: occurrenceDate,
      department: departmentRef,
      endsAt,
      professor: professorRef,
      professorName: professorName || "Docente",
      startsAt,
      status: conflicts.length > 0 ? "REJECTED" : "PENDING",
    };

    if (conflicts.length > 0) {
      newBooking.rejectionReason = buildConflictRejectionReason(
        occurrenceDate,
        conflicts
      );
    }

    const docRef = await addDoc(requestsCollection, newBooking);
    createdIds.push(docRef.id);

    if (conflicts.length > 0) {
      rejectedDates.push(occurrenceDate);
    } else {
      pendingDates.push(occurrenceDate);
    }
  }

  return {
    createdIds,
    pendingDates,
    rejectedDates,
  };
}

export async function getDepartmentBookingRequests(departmentId, statusFilter = null) {
  if (!departmentId) {
    throw new Error("Dipartimento amministratore non assegnato.");
  }

  try {
    await autoRejectExpiredBookingRequests({ departmentId });
  } catch {
    // Failure in auto-reject background query should not break request retrieval
  }

  const requestsCollection = collection(db, "bookingRequest");
  const deptRef = doc(db, "departments", departmentId);

  let q;
  if (statusFilter && statusFilter !== "ALL") {
    q = query(
      requestsCollection,
      where("department", "==", deptRef),
      where("status", "==", statusFilter)
    );
  } else {
    q = query(
      requestsCollection,
      where("department", "==", deptRef)
    );
  }

  const snapshot = await getDocs(q);
  const docs = snapshot?.docs || [];

  const requests = await Promise.all(
    docs.map(async (docSnapshot) => {
      const data = docSnapshot.data();
      let classroom = "Aula";
      if (data.classroom) {
        if (typeof data.classroom === "string") {
          classroom = data.classroom;
        } else if (data.classroom.id) {
          try {
            const classroomDoc = await getDoc(data.classroom);
            if (classroomDoc && classroomDoc.exists()) {
              const cData = classroomDoc.data();
              classroom = cData.name
                ? `${cData.name}${cData.cubo ? ` (Cubo ${cData.cubo})` : ""}`
                : data.classroom.id;
            } else {
              classroom = data.classroom.id;
            }
          } catch {
            classroom = data.classroom.id;
          }
        }
      }

      let professorUniversityId = data.professorUniversityId || "";
      if (!professorUniversityId && data.professor) {
        try {
          const profDocRef =
            typeof data.professor === "string"
              ? doc(db, "users", data.professor)
              : data.professor;
          const profSnapshot = await getDoc(profDocRef);
          if (profSnapshot && profSnapshot.exists()) {
            professorUniversityId =
              profSnapshot.data().universityId || "";
          }
        } catch {
          professorUniversityId = data.professor?.id || "";
        }
      }

      return {
        id: docSnapshot.id,
        classroom,
        date: data.date || "",
        professorName: data.professorName || "Docente",
        professorUniversityId: professorUniversityId || "N/D",
        startTime: formatTime(data.startsAt || data.startTime),
        endTime: formatTime(data.endsAt || data.endTime),
        status: data.status || "PENDING",
        rejectionReason: data.rejectionReason || "",
        cancellationReason: data.cancellationReason || "",
      };
    })
  );

  return requests.sort((a, b) => (
    (a.date || "").localeCompare(b.date || "") ||
    (a.startTime || "").localeCompare(b.startTime || "")
  ));
}

export async function getPendingBookingRequests(departmentId) {
  return getDepartmentBookingRequests(departmentId, "PENDING");
}

export async function approveBookingRequest(requestId) {
  if (!requestId) {
    throw new Error("ID della richiesta obbligatorio.");
  }
  const bookingRef = doc(db, "bookingRequest", requestId);
  await runTransaction(db, async (transaction) => {
    const bookingSnapshot = await transaction.get(bookingRef);
    if (!bookingSnapshot.exists()) {
      throw new Error("Richiesta di prenotazione non trovata.");
    }
    const bookingData = bookingSnapshot.data();
    if (bookingData.status !== "PENDING") {
      throw new Error("È possibile approvare solo richieste in attesa.");
    }

    if (bookingData.classroom && (bookingData.startsAt || bookingData.startTime)) {
      const classroomRef =
        typeof bookingData.classroom === "string"
          ? doc(db, "classrooms", bookingData.classroom)
          : bookingData.classroom;

      let classroomSnapshot = null;
      if (classroomRef && typeof classroomRef === "object") {
        try {
          classroomSnapshot = await transaction.get(classroomRef);
        } catch {
          // Nel caso in cui classroomRef non sia configurato per la get nei mock di test
        }
      }

      const conflicts = await findOverlappingApprovedBookings({
        classroomRef,
        date: bookingData.date,
        candidateBooking: { id: requestId, ...bookingData },
        excludeId: requestId,
      });

      if (conflicts.length > 0) {
        throw new Error(
          "Impossibile approvare la richiesta: l'aula è già prenotata nella fascia oraria richiesta."
        );
      }

      if (
        classroomSnapshot &&
        typeof classroomSnapshot.exists === "function" &&
        classroomSnapshot.exists()
      ) {
        transaction.update(classroomRef, {
          lastBookingApproval: serverTimestamp(),
        });
      }
    }

    transaction.update(bookingRef, {
      status: "APPROVED",
    });
  });

  // creiamo l'ogettto per inviare l'email dai dati ottenuti tramite ref e snapshot
  const bookingSnapshot = await getDoc(bookingRef);//fuori da callback bisogna usare getDoc
  if (!bookingSnapshot.exists()) {
    throw new Error("Richiesta di prenotazione non trovata.");
  }
  const bookingData = bookingSnapshot.data();

  // RIFERIMENTO->SNAPSHOT->DATA, se avessi avuto l'id il ref si trovava con doc(db, nomeDocumento, id)
  const professorSnapshot = await getDoc(bookingData.professor);
  if (!professorSnapshot.exists()) {
    throw new Error("Professore non trovato.");
  }
  const professorData = professorSnapshot.data();

  const classroomSnapshot = await getDoc(bookingData.classroom);
  if (!classroomSnapshot.exists()) {
    throw new Error("Aula non trovata.");
  }

  const classroomData = classroomSnapshot.data();

  await sendEmailService(professorData.contactEmail, import.meta.env.VITE_EMAILJS_ACCEPTANCE_SUBJECT,
    AcceptanceTemplate(
      bookingData.professorName,
      classroomData.name,
      bookingData.date,
      formatTime(bookingData.startsAt),
      formatTime(bookingData.endsAt)
    )
  )

  try {
    await rejectOverlappingPendingRequests({
      id: requestId,
      classroom: bookingData.classroom,
      date: bookingData.date,
      startsAt: bookingData.startsAt,
      endsAt: bookingData.endsAt,
      startTime: bookingData.startTime,
      endTime: bookingData.endTime,
      classroomName: classroomData.name,
    });
  } catch {
    // Conserviamo il comportamento precedente se il rifiuto automatico fallisce.
  }

}

export async function rejectBookingRequest(requestId, rejectReason) {
  if (!requestId) {
    throw new Error("ID della richiesta obbligatorio.");
  }

  if (typeof rejectReason !== "string") {
    throw new Error("Per favore inserisci una stringa di testo valida.");
  }

  const reason = rejectReason.trim();

  if (!reason) {
    throw new Error("Motivazione del rifiuto richiesta.");
  }

  if (reason.length > 500) {
    throw new Error(
      "La motivazione del rifiuto non può superare 500 caratteri."
    );
  }

  const bookingRef = doc(db, "bookingRequest", requestId);

  await runTransaction(db, async (transaction) => {
    const bookingSnapshot = await transaction.get(bookingRef);

    if (!bookingSnapshot.exists()) {
      throw new Error("Richiesta di prenotazione non trovata.");
    }

    if (bookingSnapshot.data().status !== "PENDING") {
      throw new Error("È possibile rifiutare solo richieste in attesa.");
    }

    transaction.update(bookingRef, {
      rejectionReason: reason,
      status: "REJECTED",
    });
  });

  // creiamo l'ogettto per inviare l'email dai dati ottenuti tramite ref e snapshot
  const bookingSnapshot = await getDoc(bookingRef);//fuori da callback bisogna usare getDoc
  if (!bookingSnapshot.exists()) {
    throw new Error("Richiesta di prenotazione non trovata.");
  }
  const bookingData = bookingSnapshot.data();

  // RIFERIMENTO->SNAPSHOT->DATA, se avessi avuto l'id il ref si trovava con doc(db, nomeDocumento, id)
  const professorSnapshot = await getDoc(bookingData.professor);
  if (!professorSnapshot.exists()) {
    throw new Error("Professore non trovato.");
  }
  const professorData = professorSnapshot.data();

  const classroomSnapshot = await getDoc(bookingData.classroom);
  if (!classroomSnapshot.exists()) {
    throw new Error("Aula non trovata.");
  }

  const classroomData = classroomSnapshot.data();

  await sendEmailService(professorData.contactEmail, import.meta.env.VITE_EMAILJS_REJECTION_SUBJECT,
    RejectionTemplate(
      bookingData.professorName,
      classroomData.name,
      bookingData.date,
      formatTime(bookingData.startsAt),
      formatTime(bookingData.endsAt)
    )
  )

}

export async function getProfessorBookingRequests(professorId) {
  if (!professorId) return [];
  const requestsCollection = collection(db, "bookingRequest");
  const profRef = doc(db, "users", professorId);
  const professorQuery = query(
    requestsCollection,
    where("professor", "==", profRef)
  );
  const snapshot = await getDocs(professorQuery);
  const docs = snapshot?.docs || [];
  const requests = await Promise.all(
    docs.map(async (docSnapshot) => {
      const data = docSnapshot.data();
      let classroom = "Aula";
      if (data.classroom) {
        if (typeof data.classroom === "string") {
          classroom = data.classroom;
        } else if (data.classroom.id) {
          try {
            const classroomDoc = await getDoc(data.classroom);
            if (classroomDoc.exists()) {
              const cData = classroomDoc.data();
              classroom = cData.name
                ? `${cData.name}${cData.cubo ? ` (Cubo ${cData.cubo})` : ""}`
                : data.classroom.id;
            } else {
              classroom = data.classroom.id;
            }
          } catch {
            classroom = data.classroom.id;
          }
        }
      }
      return {
        id: docSnapshot.id,
        classroom,
        date: data.date || "",
        startTime: formatTime(data.startsAt || data.startTime),
        endTime: formatTime(data.endsAt || data.endTime),
        status: data.status || "PENDING",
        reason: data.rejectionReason || data.cancellationReason || "",
        cancellationReason: data.cancellationReason || "",
        startsAt: data.startsAt || null,
        endsAt: data.endsAt || null,
      };
    })
  );
  return requests.sort((a, b) => (
    (b.date || "").localeCompare(a.date || "") ||
    (b.startTime || "").localeCompare(a.startTime || "")
  ));
}

export function isFutureBooking(booking, now = new Date()) {
  if (!booking) return false;

  const nowMs = now instanceof Date ? now.getTime() : Number(now);

  if (booking.startsAt?.toDate) {
    return booking.startsAt.toDate().getTime() > nowMs;
  }
  if (booking.startsAt instanceof Date) {
    return booking.startsAt.getTime() > nowMs;
  }
  if (typeof booking.startsAt === "number") {
    return booking.startsAt > nowMs;
  }

  const rawStart = booking.startsAt || booking.startTime;
  if (booking.date && rawStart) {
    const timeStr = formatTime(rawStart);
    try {
      const dt = toRomeDate(booking.date, timeStr);
      return dt.getTime() > nowMs;
    } catch {
      const dt = new Date(`${booking.date}T${timeStr}:00`);
      return dt.getTime() > nowMs;
    }
  }

  return false;
}

export async function cancelBookingRequest(requestId, professorId = null) {
  if (!requestId) {
    throw new Error("ID della richiesta obbligatorio.");
  }

  const bookingRef = doc(db, "bookingRequest", requestId);
  const bookingSnapshot = await getDoc(bookingRef);

  if (!bookingSnapshot.exists()) {
    throw new Error("Richiesta di prenotazione non trovata.");
  }

  const data = bookingSnapshot.data();

  if (professorId && data.professor) {
    const profId =
      data.professor.id ||
      (typeof data.professor === "string" ? data.professor : null);
    if (profId && profId !== professorId) {
      throw new Error("Non sei autorizzato a cancellare questa richiesta.");
    }
  }

  if (data.status !== "PENDING" && data.status !== "APPROVED") {
    throw new Error(
      "È possibile cancellare solo richieste in attesa o approvate."
    );
  }

  if (!isFutureBooking(data)) {
    throw new Error("Non è possibile cancellare prenotazioni passate.");
  }

  await deleteDoc(bookingRef);

  if (import.meta.env.VITE_EMAILJS_IS_ACTIVE !== "true") {
    return;
  }

  try {
    const professorRef = typeof data.professor === "string"
      ? doc(db, "users", resolveRefId(data.professor))
      : data.professor;
    const professorSnapshot = await getDoc(professorRef);
    if (!professorSnapshot.exists()) {
      throw new Error("Professore non trovato.");
    }
    const professorData = professorSnapshot.data();
    if (!professorData.contactEmail) {
      throw new Error("Indirizzo email del professore mancante.");
    }

    const classroomRef = typeof data.classroom === "string"
      ? doc(db, "classrooms", resolveRefId(data.classroom))
      : data.classroom;
    const classroomSnapshot = await getDoc(classroomRef);
    if (!classroomSnapshot.exists()) {
      throw new Error("Aula non trovata.");
    }

    const classroomData = classroomSnapshot.data();
    await sendEmailService(
      professorData.contactEmail,
      import.meta.env.VITE_EMAILJS_CANCELLATION_SUBJECT,
      CancellationTemplate(
        data.professorName,
        classroomData.name,
        data.date,
        formatTime(data.startsAt || data.startTime),
        formatTime(data.endsAt || data.endTime)
      )
    );
  } catch (error) {
    // La prenotazione è già stata cancellata. Registriamo solo l'errore della notifica.
    console.warn("Invio della conferma di cancellazione non riuscito.", error);
  }
}

export async function rescheduleBookingRequest(requestId,
  { date, startTime, endTime } = {}, professorId = null) {
  if (!requestId) {
    throw new Error("ID della richiesta obbligatorio.");
  }

  const bookingRef = doc(db, "bookingRequest", requestId);
  const bookingSnapshot = await getDoc(bookingRef);

  if (!bookingSnapshot.exists()) {
    throw new Error("Richiesta di prenotazione non trovata.");
  }

  const data = bookingSnapshot.data();

  if (professorId && data.professor) {
    const profId =
      data.professor.id ||
      (typeof data.professor === "string" ? data.professor : null);
    if (profId && profId !== professorId) {
      throw new Error("Non sei autorizzato a modificare questa richiesta.");
    }
  }

  if (data.status !== "APPROVED") {
    throw new Error("È possibile modificare solo prenotazioni approvate.");
  }

  if (!isFutureBooking(data)) {
    throw new Error("Non è possibile modificare prenotazioni passate.");
  }

  validateBookingData({
    ...data,
    date,
    startTime,
    endTime,
  });

  const currentStartTime = formatTime(data.startsAt || data.startTime);
  const currentEndTime = formatTime(data.endsAt || data.endTime);

  if (
    data.date === date &&
    currentStartTime === startTime &&
    currentEndTime === endTime
  ) {
    throw new Error(
      "Seleziona una nuova data o un nuovo orario rispetto alla prenotazione attuale."
    );
  }

  const resolvedClassroomId =
    typeof data.classroom === "string" ? data.classroom : data.classroom?.id;
  const classroomRef =
    typeof data.classroom === "string"
      ? doc(db, "classrooms", data.classroom)
      : data.classroom;

  const conflicts = await findOverlappingApprovedBookings({
    classroomRef,
    date,
    candidateBooking: {
      id: requestId,
      classroom: resolvedClassroomId,
      date,
      startTime,
      endTime,
    },
    excludeId: requestId,
  });

  if (conflicts.length > 0) {
    const occupiedSlots = [
      ...new Set(conflicts.map(formatSlot).filter(Boolean)),
    ];
    if (occupiedSlots.length > 0) {
      const slotLabel =
        occupiedSlots.length === 1
          ? `nella fascia oraria ${occupiedSlots[0]}`
          : `nelle fasce orarie ${occupiedSlots.join(", ")}`;
      throw new Error(
        `Modifica non consentita: l'aula è già prenotata il ${date} ${slotLabel}.`
      );
    }
    throw new Error(
      `Modifica non consentita: l'aula è già prenotata il ${date} nella fascia oraria richiesta.`
    );
  }

  const startsAt = Timestamp.fromDate(toRomeDate(date, startTime));
  const endsAt = Timestamp.fromDate(toRomeDate(date, endTime));

  await updateDoc(bookingRef, {
    date,
    startsAt,
    endsAt,
    status: "PENDING",
  });

  return {
    id: requestId,
    date,
    startTime,
    endTime,
    startsAt,
    endsAt,
    status: "PENDING",
  };
}

function normalizeClassroomIds(classroomIds, classroomId) {
  const rawList = Array.isArray(classroomIds)
    ? classroomIds
    : classroomId
      ? [classroomId]
      : [];

  return [
    ...new Set(
      rawList
        .map((item) =>
          typeof item === "string" ? item.trim() : item?.id || ""
        )
        .filter(Boolean)
    ),
  ];
}

function resolveRefId(refOrString) {
  if (!refOrString) return "";
  if (typeof refOrString === "string") {
    const parts = refOrString.split("/").filter(Boolean);
    return parts[parts.length - 1] || "";
  }
  if (refOrString.id) return refOrString.id;
  if (typeof refOrString.path === "string") {
    const parts = refOrString.path.split("/").filter(Boolean);
    return parts[parts.length - 1] || "";
  }
  return "";
}

async function resolveClassroomDisplayName(classroomRef, fallbackId) {
  try {
    const classroomDoc = await getDoc(classroomRef);
    if (classroomDoc && classroomDoc.exists()) {
      const cData = classroomDoc.data();
      return cData?.name || fallbackId;
    }
  } catch {
    // Fallback al solo ID se la lettura dell'aula fallisce
  }
  return fallbackId;
}

/**
 * Restituisce le prenotazioni attive (PENDING o APPROVED) associate alle aule indicate.
 */
export async function getActiveClassroomBookings({
  departmentId,
  classroomIds,
  classroomId,
} = {}) {
  if (!departmentId) {
    throw new Error("Dipartimento amministratore non assegnato.");
  }

  const normalizedClassroomIds = normalizeClassroomIds(
    classroomIds,
    classroomId
  );
  if (normalizedClassroomIds.length === 0) {
    return [];
  }

  const requestsCollection = collection(db, "bookingRequest");
  const deptRef = doc(db, "departments", departmentId);
  const activeBookings = [];

  for (const targetClassroomId of normalizedClassroomIds) {
    const classroomRef = doc(db, "classrooms", targetClassroomId);
    const classroomName = await resolveClassroomDisplayName(
      classroomRef,
      targetClassroomId
    );
    const q = query(
      requestsCollection,
      where("department", "==", deptRef),
      where("classroom", "==", classroomRef)
    );
    const snapshot = await getDocs(q);
    const docs = snapshot?.docs || [];

    for (const docSnapshot of docs) {
      const data =
        typeof docSnapshot.data === "function"
          ? docSnapshot.data()
          : docSnapshot;
      const status = (data.status || "PENDING").toUpperCase();
      if (status !== "PENDING" && status !== "APPROVED") {
        continue;
      }

      activeBookings.push({
        id: docSnapshot.id,
        classroomId: targetClassroomId,
        classroomName,
        date: data.date || "",
        startTime: formatTime(data.startsAt || data.startTime),
        endTime: formatTime(data.endsAt || data.endTime),
        status,
        professorId: resolveRefId(data.professor),
        professorRef: data.professor || null,
        professorName: data.professorName || "Docente",
      });
    }
  }

  return activeBookings.sort(
    (a, b) =>
      (a.date || "").localeCompare(b.date || "") ||
      (a.startTime || "").localeCompare(b.startTime || "")
  );
}

/**
 * Annulla in blocco tutte le prenotazioni attive delle aule selezionate e notifica via email
 * i docenti coinvolti includendo esclusivamente le prenotazioni effettivamente annullate.
 */
export async function bulkCancelClassroomBookings({
  departmentId,
  classroomIds,
  classroomId,
  reason = "",
} = {}) {
  if (!departmentId) {
    throw new Error("Dipartimento amministratore non assegnato.");
  }

  const normalizedClassroomIds = normalizeClassroomIds(
    classroomIds,
    classroomId
  );
  if (normalizedClassroomIds.length === 0) {
    throw new Error("Seleziona almeno un'aula.");
  }

  if (typeof reason !== "string") {
    throw new Error("Per favore inserisci una stringa di testo valida.");
  }

  const trimmedReason = reason.trim();
  if (trimmedReason.length > 500) {
    throw new Error(
      "La motivazione dell'annullamento non può superare 500 caratteri."
    );
  }

  const activeBookings = await getActiveClassroomBookings({
    departmentId,
    classroomIds: normalizedClassroomIds,
  });

  const cancelledBookings = [];
  const failedBookings = [];

  for (const booking of activeBookings) {
    const bookingRef = doc(db, "bookingRequest", booking.id);
    const updatePayload = trimmedReason
      ? { status: "CANCELLED", cancellationReason: trimmedReason }
      : { status: "CANCELLED" };

    try {
      await runTransaction(db, async (transaction) => {
        const bookingSnapshot = await transaction.get(bookingRef);
        if (!bookingSnapshot.exists()) {
          throw new Error("Richiesta di prenotazione non trovata.");
        }

        const currentStatus = (
          bookingSnapshot.data().status || "PENDING"
        ).toUpperCase();
        if (currentStatus !== "PENDING" && currentStatus !== "APPROVED") {
          throw new Error(
            "La prenotazione non è più in uno stato annullabile."
          );
        }

        transaction.update(bookingRef, updatePayload);
      });

      cancelledBookings.push({
        id: booking.id,
        classroomId: booking.classroomId,
        classroomName: booking.classroomName,
        date: booking.date,
        startTime: booking.startTime,
        endTime: booking.endTime,
        previousStatus: booking.status,
        status: "CANCELLED",
        cancellationReason: trimmedReason,
        professorId: booking.professorId,
        professorRef: booking.professorRef,
        professorName: booking.professorName,
      });
    } catch (err) {
      failedBookings.push({
        id: booking.id,
        classroomId: booking.classroomId,
        classroomName: booking.classroomName,
        date: booking.date,
        startTime: booking.startTime,
        endTime: booking.endTime,
        professorId: booking.professorId,
        professorName: booking.professorName,
        error: err?.message || "Errore durante l'annullamento.",
      });
    }
  }

  // Raggruppiamo solo le prenotazioni annullate con successo per docente.
  const bookingsByProfessor = new Map();
  for (const cancelled of cancelledBookings) {
    const profKey =
      cancelled.professorId ||
      resolveRefId(cancelled.professorRef) ||
      `unknown:${cancelled.professorName}`;
    if (!bookingsByProfessor.has(profKey)) {
      bookingsByProfessor.set(profKey, {
        professorId: cancelled.professorId,
        professorRef: cancelled.professorRef,
        professorName: cancelled.professorName,
        bookings: [],
      });
    }
    bookingsByProfessor.get(profKey).bookings.push(cancelled);
  }

  const notifiedProfessors = [];
  const failedNotifications = [];

  for (const group of bookingsByProfessor.values()) {
    const sortedBookings = [...group.bookings].sort(
      (a, b) =>
        (a.date || "").localeCompare(b.date || "") ||
        (a.startTime || "").localeCompare(b.startTime || "")
    );

    const profRef =
      group.professorRef && typeof group.professorRef === "object"
        ? group.professorRef
        : group.professorId
          ? doc(db, "users", group.professorId)
          : null;

    if (!profRef) {
      failedNotifications.push({
        professorId: group.professorId,
        professorName: group.professorName,
        error: "Riferimento docente mancante.",
      });
      continue;
    }

    try {
      const professorSnapshot = await getDoc(profRef);
      if (!professorSnapshot || !professorSnapshot.exists()) {
        failedNotifications.push({
          professorId: group.professorId,
          professorName: group.professorName,
          error: "Docente non trovato.",
        });
        continue;
      }

      const professorData = professorSnapshot.data();
      if (!professorData?.contactEmail) {
        failedNotifications.push({
          professorId: group.professorId,
          professorName:
            professorData?.displayName || group.professorName,
          error: "Indirizzo email di contatto mancante.",
        });
        continue;
      }

      await sendBulkCancellationEmail({
        templateId: import.meta.env?.VITE_EMAILJS_TEMPLATE_CANCELLATION_ID,
        professorName:
          professorData.displayName || group.professorName || "Docente",
        bookings: sortedBookings.map((item) => ({
          classroomName: item.classroomName,
          date: item.date,
          startTime: item.startTime,
          endTime: item.endTime,
        })),
        cancellationReason: trimmedReason,
        toEmail: professorData.contactEmail,
      });

      notifiedProfessors.push({
        professorId: group.professorId,
        professorName:
          professorData.displayName || group.professorName || "Docente",
        contactEmail: professorData.contactEmail,
        bookingsCount: sortedBookings.length,
      });
    } catch (err) {
      failedNotifications.push({
        professorId: group.professorId,
        professorName: group.professorName,
        error: err?.message || "Errore durante l'invio dell'email.",
      });
    }
  }

  return {
    cancelledBookings,
    failedBookings,
    notifiedProfessors,
    failedNotifications,
  };
}
