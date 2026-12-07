import emailjs from "@emailjs/browser";

// queste 2 saranno sempre uguali perche associate all'account che invia le email
const serviceId=import.meta.env.VITE_EMAILJS_SERVICE_ID
const templateId=import.meta.env.VITE_EMAILJS_TEMPLATE_ID
const publicKey=import.meta.env.VITE_EMAILJS_PUBLIC_KEY

//otteniamo la chiave del template perche cambia in base all'azione per la quale vogliamo notificare
//ora il servizio email js richiede direttamente il content che forma l'email html compreso, cosi con un unico template possiamo mandare ogni tipo di email

export function sendEmailService(to_email, subject, content){
    if(import.meta.env.VITE_EMAILJS_IS_ACTIVE!= "true"){
        return Promise.resolve();
    }
    return emailjs.send(
        serviceId,//email di invio
        templateId,//template
        {
            to_email: to_email,
            subject: subject,
            content: content
        },//dati che formano l'email
        {
            publicKey: publicKey,
        }
    )
}
