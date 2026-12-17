export interface ExternalOpener {
  openExternal(url: string): Promise<boolean>;
}

/**
 * Normalizza un numero di telefono per WhatsApp (`wa.me/<cifre>`).
 * - Rimuove spazi, trattini, parentesi e punti.
 * - Gestisce prefissi internazionali (`+39...`, `0039...`).
 * - Se è un numero italiano senza prefisso (9-10 cifre, cellulare o fisso),
 *   prepone automaticamente `39`.
 */
export function normalizeWhatsAppPhone(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  const hasPlus = trimmed.startsWith('+');
  let digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  } else if (!hasPlus && digits.length >= 9 && digits.length <= 10 && !digits.startsWith('39')) {
    digits = '39' + digits;
  }
  return digits;
}

/** Costruisce l'URL ufficiale `https://wa.me/...` con testo URL-encoded. */
export function buildWhatsAppUrl(phone: string | null | undefined, message: string): string {
  const digits = normalizeWhatsAppPhone(phone);
  const text = encodeURIComponent((message || '').trim());
  return digits
    ? `https://wa.me/${digits}?text=${text}`
    : `https://wa.me/?text=${text}`;
}

/** Apre WhatsApp sul desktop (via plugin shell) o in nuova scheda nel browser. */
export async function openWhatsApp(
  desktop: ExternalOpener,
  phone: string | null | undefined,
  message: string,
): Promise<void> {
  const url = buildWhatsAppUrl(phone, message);
  const opened = await desktop.openExternal(url);
  if (!opened && typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}
