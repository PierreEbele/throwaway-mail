import { area } from "../widen";

/** Mail put off for later. */
export const later = area(
  {
    menu: "Later",
    evening: "This evening",
    tomorrow: "Tomorrow morning",
    weekend: "This weekend",
    nextWeek: "Next Monday",
    choose: "Choose a time…",
    chooseTitle: "Bring this mail back on",
    done: (when: string) => `Back on ${when}`,
    backOn: (when: string) => `Out of the inbox until ${when}.`,
    now: "Bring it back now",
    broughtBack: "Back in the inbox",
    title: "Later",
    subtitle: "Mail you put off. Each one comes back to its inbox, unread, at the time shown.",
    empty: "Nothing put off",
    emptyBody: "Open a mail and choose Later to get it out of the way until you need it.",
  },
  {
    menu: "Plus tard",
    evening: "Ce soir",
    tomorrow: "Demain matin",
    weekend: "Ce week-end",
    nextWeek: "Lundi prochain",
    choose: "Choisir un moment…",
    chooseTitle: "Faire revenir ce courriel le",
    done: (when) => `De retour le ${when}`,
    backOn: (when) => `Hors de la boîte de réception jusqu’au ${when}.`,
    now: "Le faire revenir maintenant",
    broughtBack: "De retour dans la boîte de réception",
    title: "Plus tard",
    subtitle: "Les courriels remis à plus tard. Chacun revient dans sa boîte, non lu, au moment indiqué.",
    empty: "Rien de remis à plus tard",
    emptyBody: "Ouvrez un courriel et choisissez « Plus tard » pour l’écarter jusqu’au bon moment.",
  },
);
