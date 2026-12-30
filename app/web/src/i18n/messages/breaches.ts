import { area } from "../widen";

/** Public data breaches (Have I Been Pwned). */
export const breaches = area(
  {
    title: "Public data breaches",
    help: "Sites that were breached after you gave them an address, checked once a day.",
    none: "None of your addresses is concerned.",
    confirmed: (breach: string, date: string) => `This address is in the ${breach} data breach (${date}).`,
    possible: (breach: string, date: string) => `${breach} had a data breach (${date}): this address may be in it.`,
    advice: "Change your password on this site, and wherever else you used it.",
    data: (list: string) => `Exposed: ${list}`,
    replace: "Replace the address",
    dismiss: "Done",
    source: "Source: Have I Been Pwned",
  },
  {
    title: "Fuites de données publiques",
    help: "Les sites piratés après que vous leur avez donné une adresse, vérifiés une fois par jour.",
    none: "Aucune de vos adresses n’est concernée.",
    confirmed: (breach, date) => `Cette adresse figure dans la fuite de données ${breach} (${date}).`,
    possible: (breach, date) => `${breach} a subi une fuite de données (${date}) : cette adresse y figure peut-être.`,
    advice: "Changez votre mot de passe sur ce site, et partout où vous l’avez réutilisé.",
    data: (list) => `Données exposées : ${list}`,
    replace: "Remplacer l’adresse",
    dismiss: "C’est fait",
    source: "Source : Have I Been Pwned",
  },
);
