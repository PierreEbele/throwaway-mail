import { area } from "../widen";

/** Agenda: invitations found in the mail and the calendar feed. */
export const agenda = area(
  {
    title: "Agenda",
    subtitle: "Dates found in your mail.",
    empty: "Nothing ahead",
    emptyBody: "Invitations attached to a mail show up here.",
    add: "Add to the agenda",
    dismiss: "Dismiss",
    restore: "Put back",
    added: "In your agenda",
    cancelled: "Cancelled by the sender",
    recurring: "repeats",
    showDismissed: (n: number) => `Show dismissed (${n})`,
    feedTitle: "Calendar feed",
    feedHelp:
      "Subscribe to this address in Google Calendar, Apple Calendar or Thunderbird to see your agenda there. Anyone who has it can read your agenda.",
    enable: "Turn on",
    disable: "Turn off",
    renew: "New address",
    confirmRenew: "Make a new address? Calendars using the current one stop updating.",
    copy: "Copy the address",
  },
  {
    title: "Agenda",
    subtitle: "Les dates trouvées dans vos courriels.",
    empty: "Rien à venir",
    emptyBody: "Les invitations jointes à un courriel apparaissent ici.",
    add: "Ajouter à l’agenda",
    dismiss: "Écarter",
    restore: "Remettre",
    added: "Dans votre agenda",
    cancelled: "Annulé par l’expéditeur",
    recurring: "se répète",
    showDismissed: (n) => `Afficher les écartés (${n})`,
    feedTitle: "Flux d’agenda",
    feedHelp:
      "Abonnez-vous à cette adresse dans Google Agenda, Calendrier d’Apple ou Thunderbird pour y voir votre agenda. Toute personne qui la connaît peut le lire.",
    enable: "Activer",
    disable: "Désactiver",
    renew: "Nouvelle adresse",
    confirmRenew: "Créer une nouvelle adresse ? Les agendas qui utilisent l’actuelle ne seront plus mis à jour.",
    copy: "Copier l’adresse",
  },
);
