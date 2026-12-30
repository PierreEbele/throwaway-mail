import { sqliteTable, text, integer, real, blob, uniqueIndex, index, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { CARRIERS } from "../parser/carriers.js";

/**
 * Users come from single sign-on (created at the first OpenID Connect login, role synced from IdP groups) or are
 * local accounts with a password (when local login is enabled).
 */
export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  /** OpenID Connect subject; null for local accounts. */
  oidcSub: text("oidc_sub").unique(),
  /** scrypt hash ("scrypt$N$r$p$salt$hash"); null for SSO-only accounts. */
  passwordHash: text("password_hash"),
  email: text("email").notNull(),
  name: text("name"),
  role: text("role", { enum: ["admin", "user"] })
    .notNull()
    .default("user"),
  disabled: integer("disabled", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at").notNull(),
  lastLoginAt: integer("last_login_at"),
  /** TOTP secret (base32), "v1:…" when encrypted with APP_SECRET. Set during enrolment, active once totpEnabledAt is set. */
  totpSecret: text("totp_secret"),
  totpEnabledAt: integer("totp_enabled_at"),
  /** Last accepted TOTP time step, so a code cannot be replayed. */
  totpLastStep: integer("totp_last_step"),
  /**
   * JSON array of original header names kept when forwarding (lower case), besides the ones a mail needs to be read.
   * Null: forwards keep every original header.
   */
  forwardHeaderAllowlistJson: text("forward_header_allowlist_json"),
  /** Domain of new addresses when none is given: "first" active domain, a "random" one, or "rotate" through them. */
  domainChoice: text("domain_choice", { enum: ["first", "random", "rotate"] })
    .notNull()
    .default("first"),
  /** Flag addresses that received nothing this many minutes after creation (0: never). */
  noMailWarnMinutes: integer("no_mail_warn_minutes").notNull().default(15),
  /** Secret token of the calendar feed (null: off). */
  calendarToken: text("calendar_token").unique(),
  /** Days before a deadline to send its reminder (0: none). */
  deadlineReminderDays: integer("deadline_reminder_days").notNull().default(3),
  /** Ask for a passkey after the password (second factor without an authenticator app). */
  passkeySecondFactor: integer("passkey_second_factor", { mode: "boolean" }).notNull().default(false),
  /** New-address settings (JSON, see services/alias-format.ts): local-part format, default expiry and mail quota. */
  addressSettingsJson: text("address_settings_json"),
  /** JSON {enabled, start "HH:MM", end "HH:MM", tz}: no notifications then, except codes, leaks and system alerts. */
  quietHoursJson: text("quiet_hours_json"),
});

/** One-time two-factor recovery codes (sha256 hashes). */
export const recoveryCodes = sqliteTable(
  "recovery_codes",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    usedAt: integer("used_at"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("recovery_codes_user_idx").on(t.userId)],
);

/** Password accepted, second factor pending: short-lived, limited attempts. id is the sha256 of the token. */
export const loginChallenges = sqliteTable("login_challenges", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  attempts: integer("attempts").notNull().default(0),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
});

/** WebAuthn credentials (passkeys) of local accounts. */
export const passkeys = sqliteTable(
  "passkeys",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Credential id, base64url. */
    credentialId: text("credential_id").notNull().unique(),
    /** COSE public key, base64url. */
    publicKey: text("public_key").notNull(),
    counter: integer("counter").notNull().default(0),
    /** JSON array of transports reported at registration (usb, nfc, ble, internal, hybrid...). */
    transportsJson: text("transports_json"),
    deviceType: text("device_type"),
    backedUp: integer("backed_up", { mode: "boolean" }).notNull().default(false),
    name: text("name").notNull(),
    createdAt: integer("created_at").notNull(),
    lastUsedAt: integer("last_used_at"),
  },
  (t) => [index("passkeys_user_idx").on(t.userId)],
);

/** Pending WebAuthn ceremonies: one random challenge each, single use, short-lived. id is the challenge. */
export const webauthnChallenges = sqliteTable("webauthn_challenges", {
  id: text("id").primaryKey(),
  /** Set for registration and second-factor ceremonies; null for usernameless sign-in. */
  userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
  purpose: text("purpose", { enum: ["register", "login", "second_factor"] }).notNull(),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
});

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(), // sha256 of the cookie token
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    csrfToken: text("csrf_token").notNull(),
    createdAt: integer("created_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/** One-time invitations to create a local account. */
export const invites = sqliteTable("invites", {
  id: text("id").primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  email: text("email").notNull(),
  role: text("role", { enum: ["admin", "user"] })
    .notNull()
    .default("user"),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
  usedAt: integer("used_at"),
});

export const apiKeys = sqliteTable(
  "api_keys",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    keyHash: text("key_hash").notNull().unique(),
    prefix: text("prefix").notNull(),
    createdAt: integer("created_at").notNull(),
    lastUsedAt: integer("last_used_at"),
    revokedAt: integer("revoked_at"),
    /** "full" or "read" (GET/HEAD only). */
    scope: text("scope", { enum: ["full", "read"] })
      .notNull()
      .default("full"),
    /** JSON array of address ids this key is limited to; null means every address. */
    addressIds: text("address_ids", { mode: "json" }).$type<string[]>(),
    /** JSON array of domain ids this key is limited to (addresses it may create and see); null means every domain. */
    domainIds: text("domain_ids", { mode: "json" }).$type<string[]>(),
    expiresAt: integer("expires_at"),
  },
  (t) => [index("api_keys_user_idx").on(t.userId)],
);

export const domains = sqliteTable("domains", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  /** How mail reaches the app: Cloudflare Email Routing + Worker, or polling an IMAP catch-all mailbox. */
  transport: text("transport", { enum: ["cloudflare", "imap"] })
    .notNull()
    .default("cloudflare"),
  cfZoneId: text("cf_zone_id"),
  status: text("status", { enum: ["pending", "active", "error"] })
    .notNull()
    .default("pending"),
  statusDetail: text("status_detail"),
  dnsMissingJson: text("dns_missing_json"),
  unknownPolicy: text("unknown_policy", { enum: ["reject", "inbox", "auto_create"] })
    .notNull()
    .default("reject"),
  /** auto_create policy: owner of the created addresses (null: the domain owner). */
  autoCreateUserId: text("auto_create_user_id").references(() => users.id, { onDelete: "set null" }),
  /** auto_create policy: category of the created addresses (null: matched from the sender like a new address). */
  autoCreateCategoryId: text("auto_create_category_id").references((): AnySQLiteColumn => categories.id, { onDelete: "set null" }),
  /** Catch-all rule that existed in Cloudflare before the app took it over (JSON), restored when the domain is removed. */
  previousCatchAllJson: text("previous_catch_all_json"),
  /** While set, mail to unknown addresses keeps being forwarded here (the old catch-all) and is queued for review. */
  catchallForwardTo: text("catchall_forward_to"),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: integer("created_at").notNull(),
  lastCheckedAt: integer("last_checked_at"),
  /** Last mail received for this domain (any outcome): shows whether MX / Worker still deliver. */
  lastIngestAt: integer("last_ingest_at"),
});

/** Mailbox settings of a domain whose transport is "imap": mail is polled over IMAP and forwarded over SMTP. */
export const domainMailboxes = sqliteTable("domain_mailboxes", {
  domainId: text("domain_id")
    .primaryKey()
    .references(() => domains.id, { onDelete: "cascade" }),
  imapHost: text("imap_host").notNull(),
  imapPort: integer("imap_port").notNull().default(993),
  imapTls: integer("imap_tls", { mode: "boolean" }).notNull().default(true),
  imapUser: text("imap_user").notNull(),
  /** Encrypted with APP_SECRET (lib/secrets.ts). */
  imapPasswordEnc: text("imap_password_enc").notNull(),
  imapFolder: text("imap_folder").notNull().default("INBOX"),
  /** Folder processed mail is moved to (created if missing); null deletes it after processing. */
  imapDoneFolder: text("imap_done_folder").default("Processed"),
  smtpHost: text("smtp_host"),
  smtpPort: integer("smtp_port").default(465),
  /** "tls" (implicit, 465), "starttls" (587) or "none". */
  smtpSecurity: text("smtp_security", { enum: ["tls", "starttls", "none"] }).default("tls"),
  smtpUser: text("smtp_user"),
  smtpPasswordEnc: text("smtp_password_enc"),
  /** Envelope / From address used for forwarded and verification mail. */
  smtpFrom: text("smtp_from"),
  pollSeconds: integer("poll_seconds").notNull().default(60),
  lastPollAt: integer("last_poll_at"),
  lastPollError: text("last_poll_error"),
  /** Highest IMAP UID processed (with uidValidity) to never process a mail twice. */
  lastUid: integer("last_uid").notNull().default(0),
  uidValidity: integer("uid_validity"),
});

export const destinations = sqliteTable(
  "destinations",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    cfDestinationId: text("cf_destination_id"),
    verifiedAt: integer("verified_at"),
    lastError: text("last_error"),
    createdAt: integer("created_at").notNull(),
    /** Armored OpenPGP public key: forwarded mail is encrypted for it (PGP/MIME). */
    pgpPublicKey: text("pgp_public_key"),
    pgpFingerprint: text("pgp_fingerprint"),
    /** Verification by the app itself (destinations used without Cloudflare): hash of the emailed token. */
    verifyTokenHash: text("verify_token_hash"),
    verifySentAt: integer("verify_sent_at"),
    /** Replace the visible subject of encrypted forwards with "...". */
    pgpHideSubject: integer("pgp_hide_subject", { mode: "boolean" }).notNull().default(false),
    /** Position in the user's fallback chain (null: not a fallback): tried in order when forwarding to the primary fails. */
    fallbackPosition: integer("fallback_position"),
  },
  (t) => [uniqueIndex("destinations_user_email_uq").on(t.userId, t.email)],
);

export const categories = sqliteTable(
  "categories",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color").notNull().default("zinc"),
    pinned: integer("pinned", { mode: "boolean" }).notNull().default(false),
    hidden: integer("hidden", { mode: "boolean" }).notNull().default(false),
    /** Comma-separated keywords: new addresses whose site name/URL contains one land in this category. */
    autoMatch: text("auto_match"),
    /** Messages of this category's addresses are deleted after this many days (null: global setting). */
    retentionDays: integer("retention_days"),
    /** JSON {mode: "mute"} or {mode: "only", target_ids}: notification channels of its addresses (null: default). */
    notifyJson: text("notify_json"),
    position: integer("position").notNull().default(0),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [uniqueIndex("categories_user_name_uq").on(t.userId, t.name)],
);

export const addresses = sqliteTable(
  "addresses",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    domainId: text("domain_id")
      .notNull()
      .references(() => domains.id, { onDelete: "cascade" }),
    localPart: text("local_part").notNull(),
    siteName: text("site_name").notNull(),
    siteUrl: text("site_url"),
    label: text("label"),
    forwardEnabled: integer("forward_enabled", { mode: "boolean" }).notNull().default(false),
    destinationId: text("destination_id").references(() => destinations.id, { onDelete: "set null" }),
    status: text("status", { enum: ["active", "paused", "archived"] })
      .notNull()
      .default("active"),
    isUnassigned: integer("is_unassigned", { mode: "boolean" }).notNull().default(false),
    expiresAt: integer("expires_at"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    lastMessageAt: integer("last_message_at"),
    categoryId: text("category_id").references(() => categories.id, { onDelete: "set null" }),
    pinned: integer("pinned", { mode: "boolean" }).notNull().default(false),
    /** Set when the user dismissed the "never received any mail" suggestion for this address. */
    staleDismissedAt: integer("stale_dismissed_at"),
    /** JSON array of sender domains whose mail is rejected for this address. */
    blockedSendersJson: text("blocked_senders_json"),
    /** JSON array of sender domains accepted as legitimate for this site (no leak warning). */
    trustedSendersJson: text("trusted_senders_json"),
    /** Last sender whose domain does not match the site: the address has probably leaked or been sold. */
    leakSender: text("leak_sender"),
    leakAt: integer("leak_at"),
    /** Reject newsletters / promotional bulk mail (mail with a verification code still gets through). */
    blockPromos: integer("block_promos", { mode: "boolean" }).notNull().default(false),
    /** Only accept mail whose sender domain matches the site (others are rejected and logged as leaks). */
    siteLock: integer("site_lock", { mode: "boolean" }).notNull().default(false),
    /** Pause the address automatically after this many mails. */
    maxMessages: integer("max_messages"),
    /** Pause the address automatically after the first mail with a verification code. */
    burnAfterCode: integer("burn_after_code", { mode: "boolean" }).notNull().default(false),
    /** Why the address was paused automatically ("max_messages", "after_code", "panic"). */
    burnReason: text("burn_reason"),
    burnedAt: integer("burned_at"),
    /** Set when the "expires soon" reminder was sent for the current expires_at. */
    expiryRemindedAt: integer("expiry_reminded_at"),
    /** Reverse-alias replies: forwarded mail gets a per-sender Reply-To so replies go out from the alias. */
    repliesEnabled: integer("replies_enabled", { mode: "boolean" }).notNull().default(false),
    /** Secret token of the address's RSS / JSON feed (null: feed disabled). */
    feedToken: text("feed_token").unique(),
    /** JSON array of destination ids tried in order when forwarding fails (null: the user's fallback chain). */
    fallbackDestinationIdsJson: text("fallback_destination_ids_json"),
    /**
     * Scheduled rotation: "default" follows the account setting, "off", "after_leak" (rotate `rotationDays` after a
     * leak is detected) or "every" (rotate `rotationDays` after creation).
     */
    rotationMode: text("rotation_mode", { enum: ["default", "off", "after_leak", "every"] })
      .notNull()
      .default("default"),
    rotationDays: integer("rotation_days"),
    /** Days the old address keeps receiving after a rotation (null: the account setting). */
    rotationGraceDays: integer("rotation_grace_days"),
    /** Set on an address replaced by a rotation: it keeps receiving until then, then is paused. */
    rotationGraceUntil: integer("rotation_grace_until"),
    /** The address that replaced this one in a rotation. */
    rotatedToId: text("rotated_to_id"),
    /** JSON {mode: "mute"} or {mode: "only", target_ids}: overrides its category's and channels' choice (null: inherit). */
    notifyJson: text("notify_json"),
  },
  (t) => [uniqueIndex("addresses_domain_local_uq").on(t.domainId, t.localPart), index("addresses_user_idx").on(t.userId)],
);

/**
 * Triggers fill the full-text index (message_search, message_search_ids: migration 0008) on insert and delete. A
 * migration that rebuilds this table drops them: it must create them again.
 */
export const messages = sqliteTable(
  "messages",
  {
    id: text("id").primaryKey(),
    addressId: text("address_id")
      .notNull()
      .references(() => addresses.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    messageIdHeader: text("message_id_header"),
    envelopeFrom: text("envelope_from"),
    envelopeTo: text("envelope_to").notNull(),
    fromAddr: text("from_addr"),
    fromName: text("from_name"),
    subject: text("subject"),
    receivedAt: integer("received_at").notNull(),
    text: text("text"),
    html: text("html"),
    rawSize: integer("raw_size").notNull(),
    headersJson: text("headers_json"),
    spf: text("spf"),
    dkim: text("dkim"),
    dmarc: text("dmarc"),
    readAt: integer("read_at"),
    archivedAt: integer("archived_at"),
    forwarded: integer("forwarded", { mode: "boolean" }).notNull().default(false),
    forwardTo: text("forward_to"),
    /** sha256 of sender + subject + body: deduplicates retried deliveries of mail without a Message-ID. */
    bodyHash: text("body_hash"),
    /** JSON [{filename, mime_type, size, inline}]: the description; the content, if kept, is in message_attachments. */
    attachmentsJson: text("attachments_json"),
    /** Tracking pixels and tracking link parameters removed from the stored HTML. */
    trackersRemoved: integer("trackers_removed").notNull().default(0),
    /** "auth_failed" | "lookalike": possible phishing. */
    authWarning: text("auth_warning"),
    /** Newsletter / bulk mail (List-Unsubscribe, List-Id, Precedence: bulk). */
    isBulk: integer("is_bulk", { mode: "boolean" }).notNull().default(false),
    unsubscribeUrl: text("unsubscribe_url"),
    unsubscribeMailto: text("unsubscribe_mailto"),
    unsubscribeOneClick: integer("unsubscribe_one_click", { mode: "boolean" }).notNull().default(false),
    unsubscribedAt: integer("unsubscribed_at"),
    /** The original header section as received (up to 256 KB), for the "original headers" view. */
    rawHeaders: text("raw_headers"),
    /** JSON [{id, name}] of the rules that matched this mail, in evaluation order. */
    matchedRulesJson: text("matched_rules_json"),
    /** Set while a rule holds the mail in quarantine (stored, not forwarded). */
    quarantinedAt: integer("quarantined_at"),
    /** A rule asked to remove attachments from the forwarded copy. */
    stripAttachments: integer("strip_attachments", { mode: "boolean" }).notNull().default(false),
    /** Paperless-ngx: waiting, every file accepted, some file refused, or given up (null: not sent there). */
    paperless: text("paperless", { enum: ["pending", "sent", "refused", "failed"] }),
    paperlessError: text("paperless_error"),
    /** Put off until then: out of the inbox, comes back unread (services/snooze.ts). */
    snoozedUntil: integer("snoozed_until"),
    /** When it last came back: retention counts from there. */
    remindedAt: integer("reminded_at"),
  },
  (t) => [
    uniqueIndex("messages_address_msgid_uq").on(t.addressId, t.messageIdHeader),
    index("messages_address_received_idx").on(t.addressId, t.receivedAt),
    index("messages_user_idx").on(t.userId),
    index("messages_received_idx").on(t.receivedAt),
    index("messages_snoozed_idx").on(t.snoozedUntil),
  ],
);

export const extractedItems = sqliteTable(
  "extracted_items",
  {
    id: text("id").primaryKey(),
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["code", "link"] }).notNull(),
    value: text("value").notNull(),
    confidence: real("confidence").notNull(),
    method: text("method").notNull(),
    label: text("label"),
    rank: integer("rank").notNull().default(0),
  },
  (t) => [index("extracted_message_idx").on(t.messageId)],
);

/** Extra forwarding destinations of an address (mail goes to every verified one). */
export const addressDestinations = sqliteTable(
  "address_destinations",
  {
    addressId: text("address_id")
      .notNull()
      .references(() => addresses.id, { onDelete: "cascade" }),
    destinationId: text("destination_id")
      .notNull()
      .references(() => destinations.id, { onDelete: "cascade" }),
  },
  (t) => [uniqueIndex("address_destinations_uq").on(t.addressId, t.destinationId)],
);

/**
 * On-the-fly addresses: mail to <name>.<site>@domain creates an address for <site>
 * owned by the directory's user, without visiting the app first.
 */
/**
 * Address names that were deleted, with who held them: for DELETED_ADDRESS_HOLD_DAYS (services/addresses.ts) only
 * that user may register the name again, so nobody else receives mail meant for the previous holder.
 */
export const deletedAddresses = sqliteTable(
  "deleted_addresses",
  {
    id: text("id").primaryKey(),
    domainId: text("domain_id")
      .notNull()
      .references(() => domains.id, { onDelete: "cascade" }),
    localPart: text("local_part").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    deletedAt: integer("deleted_at").notNull(),
  },
  (t) => [uniqueIndex("deleted_addresses_domain_local_uq").on(t.domainId, t.localPart)],
);

export const directories = sqliteTable("directories", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull().unique(),
  createdAt: integer("created_at").notNull(),
});

/** Smart folders: a named set of /v1/addresses filters shown in the sidebar. */
export const savedSearches = sqliteTable(
  "saved_searches",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** JSON object of /v1/addresses query parameters. */
    paramsJson: text("params_json").notNull(),
    position: integer("position").notNull().default(0),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("saved_searches_user_idx").on(t.userId)],
);

/** Where to push events: ntfy / Gotify / Telegram, or a signed generic webhook. */
export const notifyTargets = sqliteTable(
  "notify_targets",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", {
      enum: ["ntfy", "gotify", "telegram", "webhook", "webpush", "apprise", "discord", "slack", "pushover", "email"],
    }).notNull(),
    name: text("name").notNull(),
    /**
     * ntfy topic URL, Gotify server URL, webhook URL, Web Push endpoint, Apprise API URL, Discord / Slack webhook URL,
     * or the recipient address of an e-mail target (unused for Telegram and Pushover).
     */
    url: text("url"),
    /**
     * ntfy access token, Gotify app token, Telegram bot token, Pushover application token, Apprise service URLs
     * (stateless API) or Web Push subscription keys (JSON {p256dh, auth}).
     */
    token: text("token"),
    /** Telegram chat id, Pushover user key or Apprise tags. */
    chatId: text("chat_id"),
    /** HMAC secret for webhooks. */
    secret: text("secret"),
    /** JSON array of event types. */
    eventsJson: text("events_json").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    lastOkAt: integer("last_ok_at"),
    lastError: text("last_error"),
    /** Webhooks: deliveries that failed for good in a row (reset by a success). */
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    /** Webhooks: set when paused automatically after repeated failures (cleared by resuming). */
    pausedAt: integer("paused_at"),
    /** Custom title / body with {variables} (null: the built-in text). Not used by webhooks (JSON payload). */
    titleTemplate: text("title_template"),
    bodyTemplate: text("body_template"),
    /** JSON {priorities: {event: level}, sound, tags}: how loud each event is on this channel. */
    optionsJson: text("options_json"),
    /** JSON {category_ids?, address_ids?}: only mail for these addresses (null: every address). */
    scopeJson: text("scope_json"),
    /** Only mail with a verification code (drops "every mail" notifications). */
    codesOnly: integer("codes_only", { mode: "boolean" }).notNull().default(false),
    /** Several mails for one address within this many seconds become one notification (0: off). */
    groupSeconds: integer("group_seconds").notNull().default(120),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("notify_targets_user_idx").on(t.userId)],
);

/** Notifications held back by quiet hours, summed up in one per channel when they end. */
export const heldNotifications = sqliteTable(
  "held_notifications",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    targetId: text("target_id")
      .notNull()
      .references(() => notifyTargets.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    site: text("site"),
    at: integer("at").notNull(),
  },
  (t) => [index("held_notifications_user_idx").on(t.userId), index("held_notifications_target_idx").on(t.targetId)],
);

/** Outbox of webhook deliveries: one row per (event, webhook target), retried with exponential backoff. */
export const webhookDeliveries = sqliteTable(
  "webhook_deliveries",
  {
    id: text("id").primaryKey(),
    targetId: text("target_id")
      .notNull()
      .references(() => notifyTargets.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Stable event id, the same for every target and every attempt (receivers deduplicate on it). */
    eventId: text("event_id").notNull(),
    eventType: text("event_type").notNull(),
    /** JSON body, signed again at every attempt. */
    payload: text("payload").notNull(),
    status: text("status", { enum: ["pending", "delivered", "failed"] })
      .notNull()
      .default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: integer("next_attempt_at").notNull(),
    lastStatus: integer("last_status"),
    lastError: text("last_error"),
    createdAt: integer("created_at").notNull(),
    deliveredAt: integer("delivered_at"),
  },
  (t) => [
    index("webhook_deliveries_due_idx").on(t.status, t.nextAttemptAt),
    index("webhook_deliveries_target_idx").on(t.targetId, t.createdAt),
  ],
);

/** App passwords for the SMTP submission server (only the SHA-256 of the random password is stored). */
export const smtpPasswords = sqliteTable(
  "smtp_passwords",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    passwordHash: text("password_hash").notNull().unique(),
    /** First characters, to tell passwords apart in the UI. */
    hint: text("hint").notNull(),
    createdAt: integer("created_at").notNull(),
    lastUsedAt: integer("last_used_at"),
    revokedAt: integer("revoked_at"),
  },
  (t) => [index("smtp_passwords_user_idx").on(t.userId)],
);

/** Every mail whose sender does not match the address's site (the address column only keeps the latest). */
export const leakEvents = sqliteTable(
  "leak_events",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    addressId: text("address_id")
      .notNull()
      .references(() => addresses.id, { onDelete: "cascade" }),
    sender: text("sender").notNull(),
    senderDomain: text("sender_domain").notNull(),
    at: integer("at").notNull(),
  },
  (t) => [index("leak_events_user_idx").on(t.userId, t.senderDomain), index("leak_events_address_idx").on(t.addressId)],
);

/**
 * Reverse-alias contacts: one per (address, external sender). Mail forwarded from the sender carries
 * Reply-To: r+<token>@<domain>; a reply from a verified destination to it is sent from the alias to `email`.
 */
export const reverseContacts = sqliteTable(
  "reverse_contacts",
  {
    id: text("id").primaryKey(),
    addressId: text("address_id")
      .notNull()
      .references(() => addresses.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    name: text("name"),
    token: text("token").notNull().unique(),
    blocked: integer("blocked", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at").notNull(),
    lastReplyAt: integer("last_reply_at"),
    replyCount: integer("reply_count").notNull().default(0),
  },
  (t) => [uniqueIndex("reverse_contacts_address_email_uq").on(t.addressId, t.email)],
);

/**
 * A site refused an address on one of our domains ("this site rejected the address"). `site` is the normalised site
 * key (host without www, or the lower-case site name). Used to pick another domain for that site automatically.
 */
export const siteRejections = sqliteTable(
  "site_rejections",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    site: text("site").notNull(),
    domainId: text("domain_id")
      .notNull()
      .references(() => domains.id, { onDelete: "cascade" }),
    addressId: text("address_id").references(() => addresses.id, { onDelete: "set null" }),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("site_rejections_user_site_domain_uq").on(t.userId, t.site, t.domainId),
    index("site_rejections_site_idx").on(t.site),
  ],
);

export const auditLog = sqliteTable(
  "audit_log",
  {
    id: text("id").primaryKey(),
    userId: text("user_id"),
    action: text("action").notNull(),
    target: text("target"),
    metaJson: text("meta_json"),
    ip: text("ip"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("audit_created_idx").on(t.createdAt), index("audit_user_idx").on(t.userId), index("audit_action_idx").on(t.action)],
);

/** Small key/value store for instance-wide state: off-site backup status, end-to-end probe settings and results. */
export const systemState = sqliteTable("system_state", {
  key: text("key").primaryKey(),
  valueJson: text("value_json").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

/**
 * Per-user mail rules, evaluated in `position` order for every stored mail. A rule applies to all the user's
 * addresses, or only to one address / one category.
 */
export const rules = sqliteTable(
  "rules",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    addressId: text("address_id").references(() => addresses.id, { onDelete: "cascade" }),
    categoryId: text("category_id").references(() => categories.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    position: integer("position").notNull().default(0),
    /** "all": every condition must match; "any": one is enough. */
    match: text("match", { enum: ["all", "any"] })
      .notNull()
      .default("all"),
    conditionsJson: text("conditions_json").notNull(),
    actionsJson: text("actions_json").notNull(),
    matchCount: integer("match_count").notNull().default(0),
    lastMatchedAt: integer("last_matched_at"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("rules_user_idx").on(t.userId, t.position)],
);

/**
 * Raw MIME of a message, kept only while it may still be needed: quarantined mail (until released or deleted) and
 * recently forwarded mail (so a failed delivery can be retried).
 */
export const messageRaw = sqliteTable("message_raw", {
  messageId: text("message_id")
    .primaryKey()
    .references(() => messages.id, { onDelete: "cascade" }),
  raw: blob("raw", { mode: "buffer" }).notNull(),
  /** Deleted after this time (null: kept as long as the message is quarantined). */
  keepUntil: integer("keep_until"),
});

/** Mail waiting to be filed in Paperless-ngx (services/paperless.ts); the row goes once Paperless has everything. */
export const paperlessOutbox = sqliteTable(
  "paperless_outbox",
  {
    messageId: text("message_id")
      .primaryKey()
      .references(() => messages.id, { onDelete: "cascade" }),
    raw: blob("raw", { mode: "buffer" }).notNull(),
    /** JSON {content, tags} when a rule asked for it (null: the address's own setting). */
    filingJson: text("filing_json"),
    /** Parts of the mail (itself, attachments) already sent. */
    done: integer("done").notNull().default(0),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: integer("next_attempt_at").notNull(),
    lastError: text("last_error"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("paperless_outbox_due_idx").on(t.nextAttemptAt)],
);

/** Parcels found in the mail (services/parcels.ts). */
export const parcels = sqliteTable(
  "parcels",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Address of the first mail about it. */
    addressId: text("address_id")
      .notNull()
      .references(() => addresses.id, { onDelete: "cascade" }),
    /** Last mail about it. */
    messageId: text("message_id").references(() => messages.id, { onDelete: "set null" }),
    carrier: text("carrier", { enum: CARRIERS }).notNull(),
    number: text("number").notNull(),
    firstAt: integer("first_at").notNull(),
    lastAt: integer("last_at").notNull(),
    deliveredAt: integer("delivered_at"),
  },
  (t) => [uniqueIndex("parcels_user_number_uq").on(t.userId, t.number), index("parcels_message_idx").on(t.messageId)],
);

/** Public data breaches that concern an address (services/breaches.ts). */
export const breaches = sqliteTable(
  "breaches",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    addressId: text("address_id")
      .notNull()
      .references(() => addresses.id, { onDelete: "cascade" }),
    /** Its name on Have I Been Pwned. */
    name: text("name").notNull(),
    title: text("title").notNull(),
    /** YYYY-MM-DD */
    breachDate: text("breach_date").notNull(),
    /** JSON array of what was exposed ("Passwords"...). */
    dataJson: text("data_json").notNull(),
    /** The address itself was found, not only its site. */
    confirmed: integer("confirmed", { mode: "boolean" }).notNull(),
    foundAt: integer("found_at").notNull(),
    dismissedAt: integer("dismissed_at"),
  },
  (t) => [uniqueIndex("breaches_uq").on(t.addressId, t.name), index("breaches_user_idx").on(t.userId)],
);

/** Dates found in the mail (services/agenda.ts): invitations, ends of trials, renewals. */
export const agendaItems = sqliteTable(
  "agenda_items",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    addressId: text("address_id")
      .notNull()
      .references(() => addresses.id, { onDelete: "cascade" }),
    /** Last mail about it. */
    messageId: text("message_id").references(() => messages.id, { onDelete: "set null" }),
    kind: text("kind", { enum: ["event", "trial_end", "renewal"] }).notNull(),
    /** What makes it unique for its address: the UID of an invitation, or the day of a deadline. */
    uid: text("uid").notNull(),
    /** Only the same sender may change or cancel it. */
    sender: text("sender"),
    title: text("title").notNull(),
    location: text("location"),
    /** Epoch ms; midnight UTC of `day` for an all-day entry. */
    startsAt: integer("starts_at").notNull(),
    endsAt: integer("ends_at"),
    /** YYYY-MM-DD of an all-day entry. */
    day: text("day"),
    tz: text("tz"),
    rrule: text("rrule"),
    sequence: integer("sequence").notNull().default(0),
    /** "added": in the calendar feed. */
    status: text("status", { enum: ["proposed", "added", "dismissed", "cancelled"] }).notNull(),
    /** When the reminder of a deadline was sent. */
    remindedAt: integer("reminded_at"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("agenda_items_uq").on(t.addressId, t.kind, t.uid),
    index("agenda_items_user_idx").on(t.userId, t.startsAt),
    index("agenda_items_message_idx").on(t.messageId),
  ],
);

/** A user's own Paperless-ngx token, entered in the app (encrypted with APP_SECRET). */
export const paperlessAccounts = sqliteTable("paperless_accounts", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  tokenEnc: text("token_enc").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

/** Addresses whose mail is filed in Paperless-ngx with their owner's token (PAPERLESS_ROUTES comes first). */
export const paperlessAddresses = sqliteTable("paperless_addresses", {
  addressId: text("address_id")
    .primaryKey()
    .references(() => addresses.id, { onDelete: "cascade" }),
  /** JSON array of Paperless tag ids. */
  tagsJson: text("tags_json").notNull(),
  content: text("content", { enum: ["attachments", "mail", "both"] }).notNull(),
});

/** Attachments kept for download, only when ATTACHMENTS_KEEP_DAYS is set. */
export const messageAttachments = sqliteTable(
  "message_attachments",
  {
    id: text("id").primaryKey(),
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    /** Index in messages.attachments_json, which has the name and type. */
    position: integer("position").notNull(),
    size: integer("size").notNull(),
    at: integer("at").notNull(),
    // Last: SQLite then reads the other columns without loading the content.
    content: blob("content", { mode: "buffer" }).notNull(),
  },
  (t) => [uniqueIndex("message_attachments_uq").on(t.messageId, t.position), index("message_attachments_at_idx").on(t.at)],
);

/** Forwards that failed or were refused, with a plain-English reason. */
export const deliveryFailures = sqliteTable(
  "delivery_failures",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    addressId: text("address_id").references(() => addresses.id, { onDelete: "set null" }),
    messageId: text("message_id").references(() => messages.id, { onDelete: "set null" }),
    destination: text("destination").notNull(),
    /** "cloudflare" (reported by the Worker) or "smtp" (IMAP domains, releases and retries). */
    transport: text("transport", { enum: ["cloudflare", "smtp"] }).notNull(),
    /** failed: temporary or unknown error; rejected: the destination refused it for good; bounced: returned later. */
    kind: text("kind", { enum: ["failed", "rejected", "bounced"] }).notNull(),
    reason: text("reason").notNull(),
    detail: text("detail"),
    /** The fallback destination that received the mail instead (null: nobody did). */
    deliveredTo: text("delivered_to"),
    retryCount: integer("retry_count").notNull().default(0),
    lastRetryAt: integer("last_retry_at"),
    /** Delivered by a retry, or dismissed by the user. */
    resolvedAt: integer("resolved_at"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("delivery_failures_user_idx").on(t.userId, t.createdAt), index("delivery_failures_message_idx").on(t.messageId)],
);

export type User = typeof users.$inferSelect;
export type Domain = typeof domains.$inferSelect;
export type Address = typeof addresses.$inferSelect;
export type Category = typeof categories.$inferSelect;
export type Destination = typeof destinations.$inferSelect;
export type AgendaItem = typeof agendaItems.$inferSelect;
export type Message = typeof messages.$inferSelect;
export type ReverseContact = typeof reverseContacts.$inferSelect;
export type Passkey = typeof passkeys.$inferSelect;
export type NotifyTarget = typeof notifyTargets.$inferSelect;
export type WebhookDelivery = typeof webhookDeliveries.$inferSelect;
export type SiteRejection = typeof siteRejections.$inferSelect;
export type ExtractedItem = typeof extractedItems.$inferSelect;
export type Rule = typeof rules.$inferSelect;
export type DeliveryFailure = typeof deliveryFailures.$inferSelect;

/**
 * Read-only share of some addresses (or of a whole category) with people who have no account: a secret link,
 * optionally protected by a password. Visitors get no account and no cookie; their visits are logged (IP, user agent).
 */
export const shares = sqliteTable(
  "shares",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Secret of the link, carried in the URL fragment (`/s#<token>`) so it never reaches server logs or Referer. */
    token: text("token").notNull().unique(),
    /** Shown to visitors once unlocked. */
    name: text("name"),
    /** Share every address currently in this category; null: the addresses in share_addresses. */
    categoryId: text("category_id").references(() => categories.id, { onDelete: "cascade" }),
    /** Share every address the owner has on this domain, future ones included. */
    domainId: text("domain_id").references(() => domains.id, { onDelete: "cascade" }),
    passwordHash: text("password_hash"),
    /** Signs visitor keys; replaced with the password or the link, which signs every visitor out. */
    keySecret: text("key_secret").notNull(),
    /** Visitors only get the verification codes (sender and time), never the mail itself. */
    codesOnly: integer("codes_only", { mode: "boolean" }).notNull().default(false),
    /** Single-use share: only mail received from this time on is shown. Null: an ordinary share. */
    singleUseSince: integer("single_use_since"),
    /** When a single-use share got its code: later mail is not shown and the link closes shortly after. */
    usedAt: integer("used_at"),
    expiresAt: integer("expires_at"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("shares_user_idx").on(t.userId)],
);

/** Openings of a share link, for its owner (kept 90 days, the last 200 per share). */
export const shareVisits = sqliteTable(
  "share_visits",
  {
    id: text("id").primaryKey(),
    shareId: text("share_id")
      .notNull()
      .references(() => shares.id, { onDelete: "cascade" }),
    at: integer("at").notNull(),
    /** "ok" | "wrong_password" */
    outcome: text("outcome", { enum: ["ok", "wrong_password"] }).notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
  },
  (t) => [index("share_visits_share_at_idx").on(t.shareId, t.at)],
);

export const shareAddresses = sqliteTable(
  "share_addresses",
  {
    shareId: text("share_id")
      .notNull()
      .references(() => shares.id, { onDelete: "cascade" }),
    addressId: text("address_id")
      .notNull()
      .references(() => addresses.id, { onDelete: "cascade" }),
  },
  (t) => [uniqueIndex("share_addresses_uq").on(t.shareId, t.addressId), index("share_addresses_address_idx").on(t.addressId)],
);

export type Share = typeof shares.$inferSelect;

/** Browsers of share visitors that asked to be told about new mail (Web Push, no account). */
export const shareSubscriptions = sqliteTable(
  "share_subscriptions",
  {
    id: text("id").primaryKey(),
    shareId: text("share_id")
      .notNull()
      .references(() => shares.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    /** "all": every mail; "codes": only mail with a verification code. */
    mode: text("mode", { enum: ["all", "codes"] })
      .notNull()
      .default("all"),
    /** JSON array of address ids within the share (null: every shared address). */
    addressIdsJson: text("address_ids_json"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [uniqueIndex("share_subscriptions_endpoint_uq").on(t.shareId, t.endpoint)],
);

export type ShareSubscription = typeof shareSubscriptions.$inferSelect;
