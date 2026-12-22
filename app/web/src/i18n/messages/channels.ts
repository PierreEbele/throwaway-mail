import { area } from "../widen";

/** Notification channels: editor, per address / category choice, quiet hours, share visitors' push. */
export const channels = area(
  {
    kinds: {
      ntfy: "ntfy",
      gotify: "Gotify",
      telegram: "Telegram",
      pushover: "Pushover",
      discord: "Discord",
      slack: "Slack",
      apprise: "Apprise",
      email: "E-mail",
      webhook: "Webhook",
      webpush: "This browser",
    } as Record<string, string>,
    kindHelp: {
      ntfy: "Full topic URL, e.g. https://ntfy.sh/my-secret-topic. Token optional.",
      gotify: "Server URL and an application token.",
      telegram: "Bot token from @BotFather and your chat id.",
      pushover: "Application token (pushover.net/apps) and your user key.",
      discord: "Channel settings → Integrations → Webhooks → copy the webhook URL.",
      slack: "An incoming webhook URL (api.slack.com/messaging/webhooks).",
      apprise:
        "URL of an apprise-api server, e.g. https://apprise.example/notify/mykey (saved config) — tags optional — or /notify with the service URLs (signal://…, matrix://…).",
      email: "A mailbox of yours. Sent through the server's outbound mail (SMTP relay or Cloudflare).",
      webhook: "Any URL (n8n, Home Assistant, Zapier…). JSON body signed with HMAC-SHA256 (x-tm-signature).",
      webpush: "Created with “Enable on this device”.",
    } as Record<string, string>,
    urlLabel: (kind: string) =>
      kind === "email"
        ? "Recipient address"
        : kind === "apprise"
          ? "Apprise API URL"
          : kind === "ntfy"
            ? "Topic URL"
            : "Webhook / server URL",
    tokenLabel: (kind: string) =>
      kind === "pushover"
        ? "Application token"
        : kind === "apprise"
          ? "Service URLs (stateless, optional)"
          : kind === "telegram"
            ? "Bot token"
            : "Token",
    chatLabel: (kind: string) => (kind === "pushover" ? "User key" : kind === "apprise" ? "Tags (optional)" : "Chat id"),
    tokenKept: "Leave empty to keep the saved one",
    newChannel: "Add a channel",
    editChannel: (n: string) => `Edit ${n}`,
    sectionConnection: "Service",
    sectionEvents: "What to send",
    sectionScope: "Which addresses",
    sectionStyle: "Look and sound",
    scopeAll: "Every address",
    scopeSome: "Only some categories or addresses",
    categories: "Categories",
    addresses: "Addresses",
    filter: "Filter",
    codesOnly: "Only mail with a verification code (no “every mail”)",
    scopeHelp: "An address or category set to “muted” or to other channels overrides this. Webhooks ignore those choices.",
    priority: "Priority",
    levels: { min: "Silent", low: "Low", default: "Normal", high: "High", urgent: "Urgent" } as Record<string, string>,
    levelsHelp: "Each service maps it to its own scale (Pushover “Urgent” repeats until acknowledged).",
    sound: "Pushover sound",
    soundDefault: "Default",
    tags: "ntfy tags (emoji)",
    tagsPlaceholder: "e.g. key,email",
    titleTemplate: "Title",
    bodyTemplate: "Text",
    templateDefault: "Built-in text",
    templateHelp: "Variables:",
    preview: "Preview",
    group: "Group close mails",
    groupHelp: "Several mails for one address within this time make one notification. Codes are always sent at once.",
    groupOff: "Off",
    groupSeconds: (n: number) => (n < 60 ? `${n} s` : `${n / 60} min`),
    save: "Save",
    saved: "Channel saved",
    create: "Add channel",
    edit: "Edit",
    scopeSummaryAll: "every address",
    scopeSummary: (c: number, a: number) =>
      [c ? `${c} categor${c > 1 ? "ies" : "y"}` : "", a ? `${a} address${a > 1 ? "es" : ""}` : ""].filter(Boolean).join(" + "),
    codesOnlyShort: "codes only",
    custom: "custom text",
    // Quiet hours
    quietTitle: "Quiet hours",
    quietHelp: "No notification during this time, except verification codes, leaks and system alerts. Webhooks keep running.",
    quietEnable: "Enable quiet hours",
    quietSummary: "Send me a summary when they end (“6 mails”)",
    from: "From",
    to: "To",
    timezone: "Time zone",
    quietSaved: "Quiet hours saved",
    // Per address / category
    notifyTitle: "Notifications",
    notifyDefault: "Default (follow the category and each channel's choice)",
    notifyMute: "Muted",
    notifyOnly: "Only these channels",
    notifyNoChannel: "No notification channel yet: add one in Account.",
    notifyHelpAddress: "Wins over the category's choice. A rule's “Notify” action still gets through.",
    notifySaved: "Notifications updated",
    mutedBadge: "muted",
    // Rules
    ruleNotify: "Notify on",
    ruleNotifyDescribe: (names: string) => `notify on ${names}`,
    // Share visitors
    visitNotify: "Notify me",
    visitNotifyOn: "Notifications on",
    visitNotifyTitle: "Get notified of new mail",
    visitNotifyHelp: "This browser shows a notification when mail arrives. No account; turn it off any time.",
    visitAll: "Every mail",
    visitCodes: "Only verification codes",
    visitWhich: "Addresses",
    visitAllAddresses: "All the shared addresses",
    visitSubscribe: "Turn on",
    visitUpdate: "Save",
    visitUnsubscribe: "Turn off",
    visitOn: "You will be notified",
    visitOff: "Notifications turned off",
    visitUnsupported: "This browser cannot show push notifications (on iPhone / iPad, add this page to the Home Screen first).",
    visitBlocked: "Notifications are blocked for this site in the browser settings.",
    subscribers: (n: number) => (n === 1 ? "1 browser notified" : `${n} browsers notified`),
  },
  {
    kinds: {
      ntfy: "ntfy",
      gotify: "Gotify",
      telegram: "Telegram",
      pushover: "Pushover",
      discord: "Discord",
      slack: "Slack",
      apprise: "Apprise",
      email: "E-mail",
      webhook: "Webhook",
      webpush: "Ce navigateur",
    },
    kindHelp: {
      ntfy: "URL complète du sujet, ex. https://ntfy.sh/mon-sujet-secret. Jeton facultatif.",
      gotify: "URL du serveur et un jeton d’application.",
      telegram: "Jeton du bot fourni par @BotFather et votre identifiant de discussion.",
      pushover: "Jeton d’application (pushover.net/apps) et votre clé utilisateur.",
      discord: "Paramètres du salon → Intégrations → Webhooks → copier l’URL du webhook.",
      slack: "Une URL de webhook entrant (api.slack.com/messaging/webhooks).",
      apprise:
        "URL d’un serveur apprise-api, ex. https://apprise.exemple/notify/macle (configuration enregistrée) — étiquettes facultatives — ou /notify avec les URL des services (signal://…, matrix://…).",
      email: "Une de vos boîtes. Envoyé par le courrier sortant du serveur (relais SMTP ou Cloudflare).",
      webhook: "N’importe quelle URL (n8n, Home Assistant, Zapier…). Corps JSON signé en HMAC-SHA256 (x-tm-signature).",
      webpush: "Créé avec « Activer sur cet appareil ».",
    },
    urlLabel: (kind) =>
      kind === "email"
        ? "Adresse du destinataire"
        : kind === "apprise"
          ? "URL de l’API Apprise"
          : kind === "ntfy"
            ? "URL du sujet"
            : "URL du webhook / serveur",
    tokenLabel: (kind) =>
      kind === "pushover"
        ? "Jeton d’application"
        : kind === "apprise"
          ? "URL des services (sans état, facultatif)"
          : kind === "telegram"
            ? "Jeton du bot"
            : "Jeton",
    chatLabel: (kind) =>
      kind === "pushover" ? "Clé utilisateur" : kind === "apprise" ? "Étiquettes (facultatif)" : "Identifiant de discussion",
    tokenKept: "Laisser vide pour garder celui enregistré",
    newChannel: "Ajouter un canal",
    editChannel: (n) => `Modifier ${n}`,
    sectionConnection: "Service",
    sectionEvents: "Quoi envoyer",
    sectionScope: "Quelles adresses",
    sectionStyle: "Apparence et son",
    scopeAll: "Toutes les adresses",
    scopeSome: "Seulement certaines catégories ou adresses",
    categories: "Catégories",
    addresses: "Adresses",
    filter: "Filtrer",
    codesOnly: "Seulement les courriels avec un code de vérification (pas « chaque courriel »)",
    scopeHelp: "Une adresse ou une catégorie réglée sur « muette » ou sur d’autres canaux l’emporte. Les webhooks ignorent ces choix.",
    priority: "Priorité",
    levels: { min: "Silencieuse", low: "Basse", default: "Normale", high: "Haute", urgent: "Urgente" },
    levelsHelp: "Chaque service la traduit sur sa propre échelle (Pushover « Urgente » sonne jusqu’à acquittement).",
    sound: "Son Pushover",
    soundDefault: "Par défaut",
    tags: "Étiquettes ntfy (emoji)",
    tagsPlaceholder: "ex. key,email",
    titleTemplate: "Titre",
    bodyTemplate: "Texte",
    templateDefault: "Texte intégré",
    templateHelp: "Variables :",
    preview: "Aperçu",
    group: "Regrouper les courriels rapprochés",
    groupHelp:
      "Plusieurs courriels pour une même adresse dans ce délai font une seule notification. Les codes partent toujours immédiatement.",
    groupOff: "Désactivé",
    groupSeconds: (n) => (n < 60 ? `${n} s` : `${n / 60} min`),
    save: "Enregistrer",
    saved: "Canal enregistré",
    create: "Ajouter le canal",
    edit: "Modifier",
    scopeSummaryAll: "toutes les adresses",
    scopeSummary: (c, a) =>
      [c ? `${c} catégorie${c > 1 ? "s" : ""}` : "", a ? `${a} adresse${a > 1 ? "s" : ""}` : ""].filter(Boolean).join(" + "),
    codesOnlyShort: "codes uniquement",
    custom: "texte personnalisé",
    quietTitle: "Heures silencieuses",
    quietHelp:
      "Aucune notification pendant cette plage, sauf les codes de vérification, les fuites et les alertes système. Les webhooks continuent.",
    quietEnable: "Activer les heures silencieuses",
    quietSummary: "M’envoyer un résumé à la fin (« 6 mails »)",
    from: "De",
    to: "À",
    timezone: "Fuseau horaire",
    quietSaved: "Heures silencieuses enregistrées",
    notifyTitle: "Notifications",
    notifyDefault: "Par défaut (suivre la catégorie et le choix de chaque canal)",
    notifyMute: "Muette",
    notifyOnly: "Seulement ces canaux",
    notifyNoChannel: "Aucun canal de notification : ajoutez-en un dans Compte.",
    notifyHelpAddress: "L’emporte sur le choix de la catégorie. L’action « Notifier » d’une règle passe quand même.",
    notifySaved: "Notifications mises à jour",
    mutedBadge: "muette",
    ruleNotify: "Notifier sur",
    ruleNotifyDescribe: (names) => `notifier sur ${names}`,
    visitNotify: "Me prévenir",
    visitNotifyOn: "Notifications activées",
    visitNotifyTitle: "Être prévenu des nouveaux courriels",
    visitNotifyHelp: "Ce navigateur affiche une notification à l’arrivée d’un courriel. Sans compte ; désactivable à tout moment.",
    visitAll: "Chaque courriel",
    visitCodes: "Seulement les codes de vérification",
    visitWhich: "Adresses",
    visitAllAddresses: "Toutes les adresses partagées",
    visitSubscribe: "Activer",
    visitUpdate: "Enregistrer",
    visitUnsubscribe: "Désactiver",
    visitOn: "Vous serez prévenu",
    visitOff: "Notifications désactivées",
    visitUnsupported:
      "Ce navigateur ne peut pas afficher de notifications push (sur iPhone / iPad, ajoutez d’abord cette page à l’écran d’accueil).",
    visitBlocked: "Les notifications sont bloquées pour ce site dans les réglages du navigateur.",
    subscribers: (n) => (n === 1 ? "1 navigateur prévenu" : `${n} navigateurs prévenus`),
  },
);
