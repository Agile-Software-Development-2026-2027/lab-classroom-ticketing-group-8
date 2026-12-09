import emailjs from "@emailjs/browser";

// queste 2 saranno sempre uguali perche associate all'account che invia le email
const serviceId=import.meta.env.VITE_EMAILJS_SERVICE_ID
const publicKey=import.meta.env.VITE_EMAILJS_PUBLIC_KEY

//otteniamo la chiave del template perche cambia in base all'azione per la quale vogliamo notificare

//template params avra la forma
/*
professor_name: "",
classroom_name: "",
booking_date: "",
start_time: "",
end_time: "",
to_email: "",
*/

export function sendEmailService(templateId, professor_name, classroom_name, booking_date, start_time, end_time, to_email){
    if(import.meta.env.VITE_EMAILJS_IS_ACTIVE!= "true"){
        return Promise.resolve();
    }
    return emailjs.send(
        serviceId,//email di invio
        templateId,//template
        {
            professor_name: professor_name,
            classroom_name: classroom_name,
            booking_date: booking_date,
            start_time: start_time,
            end_time: end_time,
            to_email: to_email,
        },//dati che formano l'email
        {
            publicKey: publicKey,
        }
    )
}

/**
 * Invia un'email riepilogativa al docente con l'elenco delle prenotazioni annullate.
 */
export function sendBulkCancellationEmail({
    templateId,
    professorName,
    bookings = [],
    cancellationReason = "",
    toEmail,
}) {
    if (import.meta.env.VITE_EMAILJS_IS_ACTIVE != "true") {
        return Promise.resolve();
    }

    const resolvedTemplateId =
        templateId ||
        import.meta.env.VITE_EMAILJS_TEMPLATE_CANCELLATION_ID ||
        import.meta.env.VITE_EMAILJS_TEMPLATE_REJECTION_ID;

    const cancelledBookingsSummary = bookings
        .map(
            (booking) =>
                `${booking.classroomName} | ${booking.date} | ${booking.startTime} - ${booking.endTime}`
        )
        .join("\n");

    const classroomNames = [
        ...new Set(bookings.map((booking) => booking.classroomName).filter(Boolean)),
    ].join(", ");

    const datesSummary =
        bookings.length <= 1
            ? bookings[0]?.date || ""
            : bookings.map((booking) => booking.date).filter(Boolean).join(", ");

    const startTimesSummary =
        bookings.length <= 1
            ? bookings[0]?.startTime || ""
            : bookings.map((booking) => booking.startTime).filter(Boolean).join(", ");

    const endTimesSummary =
        bookings.length <= 1
            ? bookings[0]?.endTime || ""
            : bookings.map((booking) => booking.endTime).filter(Boolean).join(", ");

    return emailjs.send(
        serviceId,
        resolvedTemplateId,
        {
            professor_name: professorName,
            classroom_name: classroomNames,
            booking_date: datesSummary,
            start_time: startTimesSummary,
            end_time: endTimesSummary,
            cancelled_bookings: cancelledBookingsSummary,
            bookings_count: String(bookings.length),
            cancellation_reason: cancellationReason,
            to_email: toEmail,
        },
        {
            publicKey: publicKey,
        }
    );
}
