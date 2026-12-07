


export default function AcceptanceTemplate(professor_name, classroom_name, booking_date, start_time, end_time) {

    return(
        `<div style="max-width: 600px; margin: 0 auto; font-family: Arial, sans-serif; color: #252528; line-height: 1.6;">
            <div style="padding: 20px; background-color: #b71e24; color: #ffffff;">
                <h1 style="margin: 0; font-size: 24px;">UniRoom</h1>
            </div>
            <div style="padding: 24px; border: 1px solid #e2e8f0;">
                <p>Ciao <strong>${professor_name}</strong>,</p>
                <p>La infromiamo che la sua richiesta di prenotazione per:</p>
                <table style="width: 100%; border-collapse: collapse;">
                    <tbody>
                        <tr>
                            <th style="padding: 10px; text-align: left; background-color: #f5f6f8;" scope="row">Aula</th>
                            <td style="padding: 10px; overflow-wrap: anywhere;">${classroom_name}</td>
                        </tr>
                        <tr>
                            <th style="padding: 10px; text-align: left; background-color: #f5f6f8;" scope="row">Data</th>
                            <td style="padding: 10px;">${booking_date}</td>
                        </tr>
                        <tr>
                            <th style="padding: 10px; text-align: left; background-color: #f5f6f8;" scope="row">Orario</th>
                            <td style="padding: 10px;">${start_time} &ndash; ${end_time}</td>
                        </tr>
                    </tbody>
                </table>
                <p>&egrave; stata <span style="color: #2dc26b;"><strong>ACCETTATA</strong></span>.</p>
                <p>La ringraziamo di aver utilizzato il servizio di prenotazione</p>
                <p style="margin-bottom: 0; color: #607286; font-size: 13px;">Saluti UniRoom</p>
            </div>
        </div>`
    );

}