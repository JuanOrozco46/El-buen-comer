import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Extracts a callable Colombian/international phone number (digits only, with 57 prefix for 10-digit numbers)
 * from customerPhone or a "[WhatsApp: ...]" tag inside order notes. Ignores WhatsApp @lid identifiers.
 */
export function extractCallableWhatsAppPhone(
  customerPhone?: string | null,
  notes?: string | null
): string | null {
  const candidates: string[] = [];

  if (customerPhone && !customerPhone.includes("@lid")) {
    candidates.push(customerPhone);
  }

  if (notes) {
    const match = notes.match(/\[WhatsApp:\s*([^\]]+)\]/i);
    if (match?.[1] && !match[1].includes("@lid")) {
      candidates.push(match[1]);
    }
  }

  for (const raw of candidates) {
    const digits = raw.replace(/\D/g, "");
    if (digits.length === 10 && !digits.startsWith("57")) {
      return `57${digits}`;
    }
    if (digits.length >= 10 && digits.length <= 15) {
      return digits;
    }
  }

  return null;
}

/**
 * Builds a direct WhatsApp chat URL (wa.me) for contacting a customer manually from POS or Admin.
 * Opens the chat directly without pre-filling any text.
 */
export function getWhatsAppContactUrl(params: {
  customerPhone?: string | null;
  notes?: string | null;
  customerName?: string | null;
  orderId?: number | null;
}): string | null {
  const phone = extractCallableWhatsAppPhone(params.customerPhone, params.notes);
  if (!phone) return null;

  return `https://wa.me/${phone}`;
}

/**
 * Strips internal system tags like "[WhatsApp: ...]" so only human-readable
 * schedule/food/delivery indications are displayed in POS, Kitchen, and printed tickets.
 */
export function getVisibleOrderNotes(notes?: string | null): string {
  if (!notes) return "";
  return notes
    .replace(/\n?\[WhatsApp:\s*[^\]]+\]/gi, "")
    .trim();
}

/**
 * Merges updated user-visible notes with any hidden "[WhatsApp: ...]" tag from originalNotes
 * so manual edits in POS never break WhatsApp duplicate-order tracking.
 */
export function mergeOrderNotesPreservingTags(
  newVisibleNotes: string,
  originalNotes?: string | null
): string | null {
  const cleaned = newVisibleNotes.trim();
  const waTagMatch = originalNotes?.match(/\[WhatsApp:\s*[^\]]+\]/i);
  const waTag = waTagMatch ? waTagMatch[0] : "";

  if (cleaned && waTag) return `${cleaned}\n${waTag}`;
  if (cleaned) return cleaned;
  if (waTag) return waTag;
  return null;
}
