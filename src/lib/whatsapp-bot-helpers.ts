/**
 * Helpers for WhatsApp Bot:
 * - Quoted/replied message extraction (Evolution API / Baileys v1 & v2)
 * - Smart same-day history retention (preserves unfinished/scheduled orders)
 * - Confirmed-order boundary detection in chat history
 * - Server-side duplicate order prevention (for "¿ya viene?" / status follow-ups)
 */

export interface ExtractedIncomingMessage {
  /** Raw text sent by the user (without quoted prefix) */
  rawText: string;
  /** Full text passed to buffer/AI (includes quoted context if present) */
  messageText: string;
  /** Extracted text of the quoted/replied message, if any */
  quotedText: string | null;
  /** Who sent the quoted message: "bot", "user", or "unknown" */
  quotedAuthor: "bot" | "user" | "unknown";
  /** Detected media attachment metadata (base64 populated later) */
  mediaItem: { type: "image" | "audio"; mime: string | undefined; base64: string | null } | null;
}

export interface HistoryEntry {
  role: string;
  text: string;
}

export interface PendingHistoryState {
  /** Whether an order was already confirmed (intent === "order") earlier in this history */
  hasConfirmedOrder: boolean;
  /** Timestamp (ms) of the last confirmed order if stored in history */
  lastConfirmedOrderAtMs: number | null;
  /** Items signature of the last confirmed order in history */
  lastConfirmedOrderSignature: string | null;
  /** Pending unsubmitted orderData from a "chat" turn AFTER the last confirmed order */
  pendingDraftOrderData: any | null;
  /** Whether an image was sent AFTER the last confirmed order */
  hasImageSinceLastOrder: boolean;
  /** Whether there is any user/model activity AFTER the last confirmed order */
  hasActivitySinceLastOrder: boolean;
}

export interface RecentDbOrderSummary {
  id: number;
  status: string;
  createdAt: Date;
  itemsSignature: string;
}

export type OrderSubmissionDecision =
  | { action: "BLOCK_DUPLICATE"; reason: string; existingOrderId?: number }
  | { action: "UPDATE_EXISTING"; existingOrderId: number; reason: string }
  | { action: "CREATE_NEW"; reason: string };

/**
 * Normalizes a string by removing accents, lowercasing, and trimming whitespace.
 */
export function normalizeText(str: string | null | undefined): string {
  if (!str) return "";
  return str
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Unwraps nested WhatsApp message containers (ephemeral, viewOnce, edited, documentWithCaption).
 */
export function unwrapWhatsAppMessage(m: any): any {
  if (!m || typeof m !== "object") return null;
  if (m.ephemeralMessage?.message) return unwrapWhatsAppMessage(m.ephemeralMessage.message);
  if (m.viewOnceMessage?.message) return unwrapWhatsAppMessage(m.viewOnceMessage.message);
  if (m.viewOnceMessageV2?.message) return unwrapWhatsAppMessage(m.viewOnceMessageV2.message);
  if (m.viewOnceMessageV2Extension?.message) return unwrapWhatsAppMessage(m.viewOnceMessageV2Extension.message);
  if (m.documentWithCaptionMessage?.message) return unwrapWhatsAppMessage(m.documentWithCaptionMessage.message);
  if (m.editedMessage?.message) return unwrapWhatsAppMessage(m.editedMessage.message);
  return m;
}

/**
 * Extracts readable text from a WhatsApp quotedMessage object.
 */
function extractTextFromQuotedMessage(quotedMessage: any): string | null {
  const q = unwrapWhatsAppMessage(quotedMessage);
  if (!q) return null;

  let text = "";
  if (typeof q.conversation === "string" && q.conversation.trim()) {
    text = q.conversation;
  } else if (typeof q.extendedTextMessage?.text === "string" && q.extendedTextMessage.text.trim()) {
    text = q.extendedTextMessage.text;
  } else if (q.imageMessage) {
    text = q.imageMessage.caption?.trim()
      ? `[Imagen] ${q.imageMessage.caption.trim()}`
      : "[Imagen citada]";
  } else if (q.videoMessage) {
    text = q.videoMessage.caption?.trim()
      ? `[Video] ${q.videoMessage.caption.trim()}`
      : "[Video citado]";
  } else if (q.documentMessage) {
    const label = q.documentMessage.caption?.trim() || q.documentMessage.fileName?.trim();
    text = label ? `[Documento] ${label}` : "[Documento citado]";
  } else if (q.audioMessage) {
    text = "[Audio citado]";
  } else if (typeof q.buttonsMessage?.contentText === "string" && q.buttonsMessage.contentText.trim()) {
    text = q.buttonsMessage.contentText;
  } else if (typeof q.listMessage?.description === "string" && q.listMessage.description.trim()) {
    text = q.listMessage.description;
  } else if (typeof q.listMessage?.title === "string" && q.listMessage.title.trim()) {
    text = q.listMessage.title;
  } else if (typeof q.templateMessage?.hydratedTemplate?.hydratedContentText === "string") {
    text = q.templateMessage.hydratedTemplate.hydratedContentText;
  }

  const cleaned = text.replace(/\r\n/g, "\n").trim();
  if (!cleaned) return null;

  // Keep quoted context compact so it never blows up prompts
  return cleaned.length > 500 ? cleaned.slice(0, 497) + "..." : cleaned;
}

/**
 * Normalizes a WhatsApp JID to compare participants (strips :device suffix and domain).
 */
function normalizeJidIdentity(jid: string | null | undefined): string {
  if (!jid) return "";
  const withoutDomain = jid.split("@")[0] || "";
  const withoutDevice = withoutDomain.split(":")[0] || "";
  return withoutDevice.replace(/\D/g, "") || withoutDevice.toLowerCase();
}

/**
 * Extracts text, media, and quoted/replied message context from an Evolution API / Baileys webhook payload.
 */
export function extractIncomingMessageContent(
  body: any,
  data: any,
  messageObj: any,
  senderCandidates: string[] = []
): ExtractedIncomingMessage {
  let rawText = "";
  let mediaItem: { type: "image" | "audio"; mime: string | undefined; base64: string | null } | null = null;

  if (typeof messageObj?.conversation === "string") {
    rawText = messageObj.conversation;
  } else if (typeof messageObj?.extendedTextMessage?.text === "string") {
    rawText = messageObj.extendedTextMessage.text;
  } else if (messageObj?.imageMessage) {
    rawText = messageObj.imageMessage.caption || "";
    mediaItem = { type: "image", mime: messageObj.imageMessage.mimetype, base64: null };
  } else if (messageObj?.audioMessage) {
    mediaItem = { type: "audio", mime: messageObj.audioMessage.mimetype, base64: null };
  } else if (messageObj?.documentMessage) {
    rawText = messageObj.documentMessage.caption || "";
    if (messageObj.documentMessage.mimetype?.startsWith("image")) {
      mediaItem = { type: "image", mime: messageObj.documentMessage.mimetype, base64: null };
    }
  } else if (typeof messageObj?.buttonsResponseMessage?.selectedDisplayText === "string") {
    rawText = messageObj.buttonsResponseMessage.selectedDisplayText;
  } else if (typeof messageObj?.listResponseMessage?.title === "string") {
    rawText = messageObj.listResponseMessage.title;
  } else if (typeof messageObj?.templateButtonReplyMessage?.selectedDisplayText === "string") {
    rawText = messageObj.templateButtonReplyMessage.selectedDisplayText;
  }

  rawText = rawText.trim();

  // Locate contextInfo across all Evolution API / Baileys payload variations
  const contextInfo =
    messageObj?.extendedTextMessage?.contextInfo ||
    messageObj?.imageMessage?.contextInfo ||
    messageObj?.videoMessage?.contextInfo ||
    messageObj?.audioMessage?.contextInfo ||
    messageObj?.documentMessage?.contextInfo ||
    messageObj?.stickerMessage?.contextInfo ||
    messageObj?.buttonsResponseMessage?.contextInfo ||
    messageObj?.listResponseMessage?.contextInfo ||
    messageObj?.templateButtonReplyMessage?.contextInfo ||
    messageObj?.contextInfo ||
    data?.contextInfo ||
    data?.message?.contextInfo ||
    null;

  const quotedMessage = contextInfo?.quotedMessage || null;
  const quotedText = extractTextFromQuotedMessage(quotedMessage);

  let quotedAuthor: "bot" | "user" | "unknown" = "unknown";
  if (quotedText && contextInfo?.participant) {
    const participantId = normalizeJidIdentity(contextInfo.participant);
    const botId = normalizeJidIdentity(body?.sender);
    const normalizedSenders = senderCandidates.map(normalizeJidIdentity).filter(Boolean);

    if (botId && participantId === botId) {
      quotedAuthor = "bot";
    } else if (participantId && normalizedSenders.includes(participantId)) {
      quotedAuthor = "user";
    }
  }

  let messageText = rawText;
  if (quotedText) {
    const authorLabel =
      quotedAuthor === "bot"
        ? "del restaurante"
        : quotedAuthor === "user"
          ? "del cliente"
          : "anterior";
    const quotePrefix = `[Respondiendo al mensaje citado ${authorLabel}: "${quotedText}"]`;
    messageText = rawText ? `${quotePrefix}\n${rawText}` : quotePrefix;
  }

  return {
    rawText,
    messageText,
    quotedText,
    quotedAuthor,
    mediaItem,
  };
}

/**
 * Builds a canonical order items signature for duplicate comparison.
 * Accepts either AI orderData items ({ productName, sizeName, quantity })
 * or DB OrderItems ({ productId, sizeName, quantity }).
 */
export function buildOrderItemsSignature(items: any[] | null | undefined): string {
  if (!Array.isArray(items) || items.length === 0) return "";
  return items
    .map((item) => {
      const idOrName =
        item.productId !== undefined && item.productId !== null
          ? `id:${item.productId}`
          : `name:${normalizeText(item.productName || item.product?.name || "")}`;
      const size = normalizeText(item.sizeName || "personal");
      const qty = Math.max(1, Number(item.quantity) || 1);
      return `${idOrName}|${size}|${qty}`;
    })
    .sort()
    .join(";");
}

/**
 * Inspects chat history respecting the confirmed-order boundary.
 * Never rescues orderData or images that belong to an ALREADY-CONFIRMED order.
 */
export function getPendingOrderStateFromHistory(history: HistoryEntry[]): PendingHistoryState {
  let hasConfirmedOrder = false;
  let lastConfirmedOrderAtMs: number | null = null;
  let lastConfirmedOrderSignature: string | null = null;
  let pendingDraftOrderData: any | null = null;
  let hasImageSinceLastOrder = false;
  let hasActivitySinceLastOrder = false;

  if (!Array.isArray(history) || history.length === 0) {
    return {
      hasConfirmedOrder,
      lastConfirmedOrderAtMs,
      lastConfirmedOrderSignature,
      pendingDraftOrderData,
      hasImageSinceLastOrder,
      hasActivitySinceLastOrder,
    };
  }

  // Scan backwards from the most recent turn to find the last confirmed order boundary
  let lastConfirmedIndex = -1;
  for (let i = history.length - 1; i >= 0; i--) {
    const h = history[i];
    if (h?.role === "model" && typeof h.text === "string") {
      try {
        const parsed = JSON.parse(h.text);
        if (parsed?.intent === "order" || parsed?._orderSavedId) {
          hasConfirmedOrder = true;
          lastConfirmedIndex = i;
          if (parsed._orderSavedAt) {
            const parsedMs = Date.parse(parsed._orderSavedAt);
            if (!Number.isNaN(parsedMs)) lastConfirmedOrderAtMs = parsedMs;
          }
          if (parsed.orderData?.items?.length > 0) {
            lastConfirmedOrderSignature = buildOrderItemsSignature(parsed.orderData.items);
          }
          break;
        }
      } catch {
        // Manual owner message (plain text), continue scanning
      }
    }
  }

  // Only inspect turns strictly AFTER lastConfirmedIndex for pending drafts and images
  const startIdx = lastConfirmedIndex + 1;
  hasActivitySinceLastOrder = startIdx < history.length;

  for (let i = history.length - 1; i >= startIdx; i--) {
    const h = history[i];
    if (!h || typeof h.text !== "string") continue;

    if (
      h.role === "user" &&
      (h.text.includes("[Imagen") || h.text.includes("[Contenía multimedia]"))
    ) {
      hasImageSinceLastOrder = true;
    }

    if (!pendingDraftOrderData && h.role === "model") {
      try {
        const parsed = JSON.parse(h.text);
        if (parsed?.orderData && Array.isArray(parsed.orderData.items) && parsed.orderData.items.length > 0) {
          pendingDraftOrderData = parsed.orderData;
        }
      } catch {
        // Ignore plain-text model messages
      }
    }
  }

  return {
    hasConfirmedOrder,
    lastConfirmedOrderAtMs,
    lastConfirmedOrderSignature,
    pendingDraftOrderData,
    hasImageSinceLastOrder,
    hasActivitySinceLastOrder,
  };
}

/**
 * Decides whether to clear WhatsApp chat history.
 * - Always clears when the calendar day changes (America/Bogota).
 * - On the SAME day:
 *   * If the user is replying/quoting a message -> keeps history (up to 12h) to preserve continuity.
 *   * If the conversation has an unfinished/pending order (no confirmed order yet, or active draft after last order)
 *     -> keeps history for the operational day (up to 12h), fixing scheduled/pre-opening orders continued later!
 *   * If the last order was already confirmed -> keeps history for 4 hours (covers late "¿ya viene?" follow-ups),
 *     clears after 4 hours so a later evening/afternoon order starts fresh.
 */
export function shouldClearChatHistory(params: {
  lastUpdateDate: Date;
  now: Date;
  history: HistoryEntry[];
  hasQuotedMessage: boolean;
}): { shouldClear: boolean; reason: string } {
  const { lastUpdateDate, now, history, hasQuotedMessage } = params;

  const lastDayStr = lastUpdateDate.toLocaleDateString("en-US", { timeZone: "America/Bogota" });
  const currentDayStr = now.toLocaleDateString("en-US", { timeZone: "America/Bogota" });

  if (lastDayStr !== currentDayStr) {
    return { shouldClear: true, reason: "day_change" };
  }

  if (!history || history.length === 0) {
    return { shouldClear: false, reason: "empty_history" };
  }

  const elapsedMs = now.getTime() - lastUpdateDate.getTime();
  const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;
  const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;

  if (elapsedMs > TWELVE_HOURS_MS) {
    return { shouldClear: true, reason: "exceeded_12h" };
  }

  if (hasQuotedMessage) {
    return { shouldClear: false, reason: "same_day_quoted_message" };
  }

  const state = getPendingOrderStateFromHistory(history);

  // If no order has been confirmed yet today, or there's an active draft after the last order,
  // preserve same-day history (e.g. customer ordered at 8:48 AM for 12:00 PM and replied at 11:13 AM).
  if (!state.hasConfirmedOrder || state.pendingDraftOrderData) {
    return { shouldClear: false, reason: "same_day_unfinished_or_scheduled_order" };
  }

  // After a confirmed order with no new draft, keep 4h of context for "¿ya viene?" follow-ups
  if (elapsedMs > FOUR_HOURS_MS) {
    return { shouldClear: true, reason: "completed_order_older_than_4h" };
  }

  return { shouldClear: false, reason: "within_4h_post_order_window" };
}

/**
 * Strips our synthetic "[Respondiendo al mensaje citado ...]" header so pattern checks
 * evaluate what the customer ACTUALLY wrote right now.
 */
export function stripQuotedPrefix(text: string): string {
  if (!text) return "";
  return text.replace(/\[Respondiendo al mensaje citado[^\]]*\]\s*/g, "").trim();
}

/**
 * Detects whether the customer explicitly asked to place a NEW / additional order
 * or explicitly asked to add/modify dishes.
 */
export function isExplicitNewOrderRequest(userText: string): boolean {
  const norm = normalizeText(stripQuotedPrefix(userText));
  if (!norm) return false;

  const newOrderPatterns = [
    /\botro pedido\b/,
    /\bnuevo pedido\b/,
    /\bsegund[oa] pedido\b/,
    /\botra orden\b/,
    /\bnueva orden\b/,
    /\bquiero pedir otr[oa]\b/,
    /\bpideme otr[oa]\b/,
    /\bmandame otr[oa]\b/,
    /\benviame otr[oa]\b/,
    /\bme mandas otr[oa]\b/,
    /\bme envias otr[oa]\b/,
    /\brepiteme\b/,
    /\buno mas\b/,
    /\botro igual\b/,
    /\bquiero otro\b/,
    /\bquiero otra\b/,
    /\bagrega(le|me|r)?\b/,
    /\bsuma(le|me|r)?\b/,
    /\banade(le|me)?\b/,
    /\btambien quiero\b/,
    /\btambien mandame\b/,
    /\bademas quiero\b/,
    /\bcambia(me|r)?\b/,
    /\ben vez de\b/,
    /\bmejor que sean\b/,
    /\bmejor quiero\b/,
  ];

  return newOrderPatterns.some((rx) => rx.test(norm));
}

/**
 * Detects explicit order-status / delivery-tracking questions
 * (e.g., "¿ya viene?", "¿ya salió el domicilio?", "hace una hora lo pedí", "en cuánto paso?").
 */
export function isOrderStatusQuestion(userText: string): boolean {
  const norm = normalizeText(stripQuotedPrefix(userText));
  if (!norm) return false;

  // If the customer is explicitly asking for a new order or change, it is NOT a pure status check
  if (isExplicitNewOrderRequest(norm)) return false;

  const statusPatterns = [
    /\bya viene\b/,
    /\bya salio\b/,
    /\bya esta\b/,
    /\bya estara\b/,
    /\bya casi\b/,
    /\bya llego\b/,
    /\bya despacharon\b/,
    /\bya enviaron\b/,
    /\bcomo va\b/,
    /\bcuanto falta\b/,
    /\bcuanto se demora\b/,
    /\bcuanto demora\b/,
    /\bcuanto tarda\b/,
    /\bse demora mucho\b/,
    /\bpor donde viene\b/,
    /\bdonde viene\b/,
    /\ben donde viene\b/,
    /\bva en camino\b/,
    /\bno ha llegado\b/,
    /\btodavia no llega\b/,
    /\baun no llega\b/,
    /\bhace (una|1|media|dos|2) hora/,
    /\bhace rato\b/,
    /\bsigo esperando\b/,
    /\bestoy esperando\b/,
    /\ba que hora llega\b/,
    /\ba que hora paso\b/,
    /\ben cuanto paso\b/,
    /\ben cuanto tiempo paso\b/,
    /\bya puedo pasar\b/,
    /\bya puedo ir\b/,
    /\bcuando llega\b/,
    /\bme avisas cuando\b/,
    /\blo pedi a las\b/,
    /\blo pedi hace\b/,
  ];

  return statusPatterns.some((rx) => rx.test(norm));
}

/**
 * Detects short polite acknowledgements ("ok", "gracias", "listo", "vale", "perfecto").
 * Note: These are only treated as post-order follow-ups when there is NO new pending draft waiting for confirmation.
 */
export function isShortAcknowledgement(userText: string): boolean {
  const norm = normalizeText(stripQuotedPrefix(userText));
  if (!norm) return false;
  if (isExplicitNewOrderRequest(norm)) return false;

  const pureAckPattern =
    /^(ok|okay|oki|okis|vale|listo|dale|bueno|perfecto|genial|excelente|gracias|muchas gracias|mil gracias|super|bien|entendido|si|si senor|si senora|claro|aja|perfecto gracias|ok gracias|listo gracias|dale gracias|muchas gracias quedo atenta|quedo atenta|quedo atento)[!.,\s]*$/;
  return pureAckPattern.test(norm);
}

/**
 * Combined check for status questions or post-order acknowledgements.
 */
export function isOrderStatusOrFollowUpMessage(userText: string): boolean {
  return isOrderStatusQuestion(userText) || isShortAcknowledgement(userText);
}

/**
 * Stricter order-confirmation phrasing detector for RECOVERY 3.
 * Only matches explicit NEW-order confirmation/registration phrases,
 * NOT status answers like "tu pedido ya va en camino" or "ya debe estar listo".
 */
export function isStrictNewOrderConfirmationText(replyText: string | null | undefined): boolean {
  if (!replyText) return false;
  const text = replyText.trim();

  // Exclude obvious status-update phrasing
  if (
    /ya va en camino|ya debe estar listo|ya sali[oó]|disculpa la demora|qu[eé] pena la demora|gracias por la paciencia|sigue en preparaci[oó]n|todav[ií]a est[aá]/i.test(
      text
    )
  ) {
    return false;
  }

  return (
    /pedido.*(confirmad[oa]|registrad[oa]|anotad[oa]|tomad[oa]|procesad[oa]|entra a preparaci[oó]n)/i.test(text) ||
    /orden.*(confirmad[oa]|registrad[oa]|anotad[oa]|procesad[oa])/i.test(text) ||
    /entra a preparaci[oó]n|pasamos.*a cocina|ya qued[oó] registrad[oa]/i.test(text) ||
    /(tu pedido|el pedido).*(llegar[aá]|estar[aá] listo para recoger).*(minuto|hora)/i.test(text)
  );
}

/**
 * Deterministic server-side guard before creating or updating an Order in DB.
 * Prevents duplicate comandas from status follow-ups ("¿ya viene?") or AI re-emissions,
 * while still allowing:
 *  - Quick amendments to a PENDING order within 10 minutes (when items actually changed)
 *  - Legitimate new/second orders (different items after 10 min, freshly negotiated draft, or explicit new-order request)
 */
export function evaluateOrderSubmissionGuard(params: {
  aggregatedUserText: string;
  incomingItemsSignature: string;
  recentOrders: RecentDbOrderSummary[];
  historyState: PendingHistoryState;
  nowMs?: number;
}): OrderSubmissionDecision {
  const {
    aggregatedUserText,
    incomingItemsSignature,
    recentOrders,
    historyState,
    nowMs = Date.now(),
  } = params;

  const explicitNewOrder = isExplicitNewOrderRequest(aggregatedUserText);
  const statusQuestion = isOrderStatusQuestion(aggregatedUserText);
  const shortAck = isShortAcknowledgement(aggregatedUserText);
  const hasNewPendingDraft = Boolean(historyState.pendingDraftOrderData);
  const latestOrder = recentOrders.length > 0 ? recentOrders[0] : null;
  const TEN_MINUTES_MS = 10 * 60 * 1000;
  const THREE_HOURS_MS = 3 * 60 * 60 * 1000;

  // 1. Recent non-cancelled order in DB (within 3h)
  if (latestOrder && nowMs - latestOrder.createdAt.getTime() <= THREE_HOURS_MS) {
    // 1a. Explicit status question ("¿ya viene?", "¿ya salió?", "hace una hora lo pedí") -> ALWAYS block duplicate
    if (statusQuestion && !explicitNewOrder) {
      return {
        action: "BLOCK_DUPLICATE",
        existingOrderId: latestOrder.id,
        reason: `Customer asked status question after recent order #${latestOrder.id} (${latestOrder.status})`,
      };
    }

    // 1b. Short acknowledgement ("ok", "gracias", "listo") when NO new draft was negotiated -> block duplicate
    if (shortAck && !hasNewPendingDraft && !explicitNewOrder) {
      return {
        action: "BLOCK_DUPLICATE",
        existingOrderId: latestOrder.id,
        reason: `Customer sent short acknowledgement with no new draft after order #${latestOrder.id} (${latestOrder.status})`,
      };
    }

    // 1c. Identical items matching ANY recent non-cancelled order (within 3h) without a newly negotiated draft or explicit new-order intent
    const matchingOrder = recentOrders.find(
      (o) =>
        nowMs - o.createdAt.getTime() <= THREE_HOURS_MS &&
        o.itemsSignature === incomingItemsSignature &&
        incomingItemsSignature.length > 0
    );

    if (matchingOrder && !explicitNewOrder && !hasNewPendingDraft) {
      return {
        action: "BLOCK_DUPLICATE",
        existingOrderId: matchingOrder.id,
        reason: `Identical items already exist in recent order #${matchingOrder.id} (${matchingOrder.status}) without new draft or explicit new-order intent`,
      };
    }
  }

  // 2. History-level guard (in case DB lookup didn't match due to phone mismatch)
  if (
    historyState.hasConfirmedOrder &&
    !hasNewPendingDraft &&
    !explicitNewOrder &&
    (statusQuestion || shortAck)
  ) {
    return {
      action: "BLOCK_DUPLICATE",
      reason: "History already contains a confirmed order with no new draft and message is a status/acknowledgement",
    };
  }

  // 3. Quick amendment window: if latest order is still PENDING and created within 10 minutes,
  //    and items actually changed (and user didn't explicitly ask for a separate second order), update it.
  if (
    latestOrder &&
    latestOrder.status === "PENDING" &&
    nowMs - latestOrder.createdAt.getTime() <= TEN_MINUTES_MS &&
    latestOrder.itemsSignature !== incomingItemsSignature &&
    !explicitNewOrder
  ) {
    return {
      action: "UPDATE_EXISTING",
      existingOrderId: latestOrder.id,
      reason: `Updating recent PENDING order #${latestOrder.id} within 10-minute amendment window`,
    };
  }

  // 4. Otherwise, legitimate new order!
  return {
    action: "CREATE_NEW",
    reason: "Legitimate new order submission",
  };
}

// =============================================================================
// WHATSAPP CALL REJECTION HELPERS (ANTI-BLOCKING)
// =============================================================================

export interface ExtractedCallEvent {
  callId: string;
  remoteJid: string;
  status: string;
  isGroup: boolean;
  isVideo: boolean;
  offline: boolean;
}

/**
 * Extracts and normalizes an incoming Evolution API / Baileys CALL webhook payload.
 * Returns null if the payload is not a CALL event or lacks a valid caller JID.
 */
export function extractIncomingCallEvent(body: any): ExtractedCallEvent | null {
  const eventType = String(body?.event || "").toLowerCase();
  if (eventType !== "call" && eventType !== "calls.upsert" && eventType !== "call.upsert") {
    return null;
  }

  const rawData = Array.isArray(body?.data) ? body.data[0] : body?.data;
  if (!rawData || typeof rawData !== "object") return null;

  const rawFrom: string =
    rawData.from || rawData.chatId || rawData.callerJid || rawData.remoteJid || "";
  const altFrom: string =
    rawData.fromAlt || rawData.chatIdAlt || rawData.remoteJidAlt || rawData.senderPn || "";
  const remoteJid = rawFrom.endsWith("@lid") && altFrom ? altFrom : rawFrom;

  if (!remoteJid) return null;

  const status = String(rawData.status || "").toLowerCase().trim();
  const isGroup = Boolean(rawData.isGroup || remoteJid.endsWith("@g.us"));
  const isVideo = Boolean(rawData.isVideo);
  const offline = Boolean(rawData.offline);
  const callId = String(rawData.id || `${remoteJid}:${rawData.date || Date.now()}`);

  return {
    callId,
    remoteJid,
    status,
    isGroup,
    isVideo,
    offline,
  };
}

/**
 * Returns true if the call status represents an incoming missed/ringing call we should handle
 * in stealth mode (ignores terminate, accept, reject, and offline missed calls).
 */
export function shouldRespondToCallEvent(call: ExtractedCallEvent): boolean {
  if (call.isGroup) return false;
  if (call.offline) return false;
  return call.status === "offer" || call.status === "ringing" || call.status === "timeout";
}

/**
 * Checks chat history (persisted in DB across serverless instances) to see whether
 * a call-rejection reply was already sent to this user within the cooldown window.
 */
export function hasRecentCallReplyInHistory(
  history: HistoryEntry[] | null | undefined,
  cooldownMs: number = 15 * 60 * 1000,
  nowMs: number = Date.now()
): boolean {
  if (!Array.isArray(history) || history.length === 0) return false;

  for (let i = history.length - 1; i >= 0; i--) {
    const h = history[i];
    if (h?.role === "model" && typeof h.text === "string") {
      try {
        const parsed = JSON.parse(h.text);
        if (parsed?._callReplyAt) {
          const ts = Date.parse(parsed._callReplyAt);
          if (!Number.isNaN(ts) && nowMs - ts < cooldownMs) {
            return true;
          }
          return false;
        }
      } catch {
        // Ignore plain-text entries
      }
    }
  }
  return false;
}

/**
 * Generates a polite, human, highly varied message informing the caller that
 * calls are not answered and orders are taken via written WhatsApp messages only.
 * Combinatorial variations prevent WhatsApp spam detection.
 */
export function getCallRejectionMessage(options?: {
  isPanicModeActive?: boolean;
  isClosed?: boolean;
}): string {
  const intros = [
    "¡Hola! Qué pena contigo,",
    "Hola, mil disculpas,",
    "¡Hola! Disculpa la molestia,",
    "Hola, un gusto saludarte.",
    "¡Buenas! Qué pena contigo,",
    "Hola, disculpa que no podamos contestar,",
    "¡Hola! Gracias por comunicarte con El Buen Comer.",
    "Hola, qué pena no poder atender tu llamada.",
  ];

  const explanations = [
    "por esta línea no atendemos llamadas, únicamente recibimos pedidos escritos por WhatsApp.",
    "en este número no podemos contestar llamadas, solo tomamos pedidos por mensaje de WhatsApp.",
    "por este medio no recibimos llamadas telefónicas ni de WhatsApp, solo atendemos pedidos por chat escrito.",
    "no tenemos habilitada la atención por llamadas, aquí solo tomamos pedidos escritos por WhatsApp.",
    "esta línea es exclusiva para pedidos por mensaje escrito en WhatsApp y no atendemos llamadas.",
    "por aquí no atendemos llamadas, únicamente gestionamos los pedidos por mensaje de texto en WhatsApp.",
  ];

  const actions = options?.isPanicModeActive
    ? [
        "En este momento además estamos pausados por alta demanda, así que escríbenos más tardecito por texto y con mucho gusto te atendemos.",
        "Justo ahora estamos al tope de capacidad; porfa escríbenos un mensaje más tardecito y apenas reactivemos te colaboramos.",
      ]
    : options?.isClosed
      ? [
          "Nuestro horario de atención es de 10:00 AM a 6:30 PM (domicilios hasta las 6:00 PM); cuando gustes nos escribes tu pedido por texto aquí mismo.",
          "En horario de servicio (10:00 AM a 6:30 PM, domicilios hasta las 6:00 PM) nos puedes escribir tu pedido por texto y con gusto te atendemos.",
        ]
      : [
          "Escríbenos por aquí en un mensaje de texto lo que deseas pedir y con mucho gusto te atendemos.",
          "Por favor déjanos tu pedido o consulta por escrito en este chat y ya mismo te colaboramos.",
          "Si nos escribes tu pedido por texto aquí mismo, te atendemos con todo gusto.",
          "Cuéntanos por mensaje escrito qué te gustaría pedir hoy y de una te ayudamos.",
          "Envíanos tu pedido por texto en este chat y con gusto lo tomamos de inmediato.",
        ];

  const emojis = [" 🙏", " 😊", " 📲", " ✍️", " 🍚", " 😉", ""];

  const closings = [
    " ¡Muchas gracias por tu comprensión!",
    " ¡Quedamos súper atentos!",
    " ¡Mil gracias!",
    " ¡Quedo atento a tu mensaje!",
    " ¡Gracias por entendernos!",
    "",
  ];

  const pick = (arr: string[]) => arr[Math.floor(Math.random() * arr.length)];
  return `${pick(intros)} ${pick(explanations)} ${pick(actions)}${pick(emojis)}${pick(closings)}`.trim();
}
