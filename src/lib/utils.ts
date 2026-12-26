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
 * Pre-fills a polite greeting in the composer without sending automatically.
 */
export function getWhatsAppContactUrl(params: {
  customerPhone?: string | null;
  notes?: string | null;
  customerName?: string | null;
  orderId?: number | null;
}): string | null {
  const phone = extractCallableWhatsAppPhone(params.customerPhone, params.notes);
  if (!phone) return null;

  const cleanName = (params.customerName || "")
    .replace(/^Recoger\s*-\s*/i, "")
    .replace(/^WA:\s*/i, "")
    .trim();

  const greeting = `Hola${cleanName ? ` ${cleanName}` : ""}, te escribimos de El Buen Comer${
    params.orderId ? ` sobre tu pedido #${params.orderId}` : ""
  }.`;

  return `https://wa.me/${phone}?text=${encodeURIComponent(greeting)}`;
}
