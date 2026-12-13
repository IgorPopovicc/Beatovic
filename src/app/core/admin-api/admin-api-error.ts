/**
 * Turns a failed admin API call into one line an administrator can act on.
 *
 * The backend answers a rejection with a plain-text body in English and a bean-validation failure
 * with a JSON map of field to message. Known texts are translated here. An unknown text is shown
 * as it came, so a reworded backend message is never hidden behind a generic line.
 */

const SERVER_UNREACHABLE = 'Server nije dostupan. Provjerite vezu i pokušajte ponovo.';
const NOT_ALLOWED = 'Nemate dozvolu za ovu akciju. Prijavite se ponovo.';

type Translation = readonly [pattern: RegExp, text: (...values: string[]) => string];

/**
 * Backend texts an administrator can trigger from the variant forms and from the size link dialog.
 * A value the backend appends (a size, a SKU, an id) is kept in the translated line.
 */
const TRANSLATIONS: readonly Translation[] = [
  // Variant create and update
  [
    /^Duplicate size attribute value:\s*(.+)$/i,
    (size) => `Veličina ${size} je već dodijeljena ovom modelu.`,
  ],
  [
    /^Duplicate size attribute values are not allowed\.?$/i,
    () => 'Ista veličina je navedena više puta. Svaku veličinu dodajte samo jednom.',
  ],
  [
    /^Only one color attribute is allowed per variant\.?$/i,
    () => 'Model može imati samo jednu boju.',
  ],
  [
    /^POL must reference a value of the POL attribute and cannot have stock quantity\.?$/i,
    () => 'Pol mora biti vrijednost atributa POL i ne može imati količinu.',
  ],
  [
    /^Display image name must be provided when uploading images\.?$/i,
    () => 'Uz nove slike unesite naziv početne slike.',
  ],
  [
    /^Cannot create variant, variant with SKU:\s*(.+?) already exists\.?$/i,
    (sku) => `Model sa SKU oznakom ${sku} već postoji.`,
  ],
  [
    /^Cannot create variant, product with provided id:\s*(.+?) not found or is not active\.?$/i,
    (id) => `Proizvod nije pronađen ili više nije aktivan: ${id}`,
  ],
  [
    /^Cannot update variant, product variant with provided id:\s*(.+?) not found or is not active\.?$/i,
    (id) => `Model nije pronađen ili više nije aktivan: ${id}`,
  ],
  [
    /^Attribute value not found\.?$/i,
    () => 'Izabrana vrijednost atributa nije pronađena ili više nije aktivna.',
  ],
  [/^Attribute not found\.?$/i, () => 'Atribut nije pronađen ili više nije aktivan.'],
  [/^Price must not be negative\.?$/i, () => 'Cijena ne može biti negativna.'],
  [
    /^Some of provided discounts not found or not active with ids:\s*(.+)$/i,
    (ids) => `Neki izabrani popusti nisu pronađeni ili više nisu aktivni: ${ids}`,
  ],
  [
    /^Cannot delete variant discount association, not found or already inactive for variantId:\s*(.+?) and discountId:\s*(.+)$/i,
    (variantId, discountId) =>
      `Popust je već uklonjen s ovog modela ili više nije aktivan (model: ${variantId}, popust: ${discountId}).`,
  ],
  [
    /^Cannot deactivate, image with id:\s*(.+?) not found or already deactivated\.?$/i,
    (id) => `Slika nije pronađena ili je već uklonjena: ${id}`,
  ],
  [
    /^Data has been modified by another process\. Please refresh and try again\.?$/i,
    () => 'Podaci su u međuvremenu izmijenjeni. Osvježite stranicu i pokušajte ponovo.',
  ],
  [
    /^The product is currently being updated\. Please try again in a few seconds\.?$/i,
    () => 'Proizvod se trenutno ažurira. Pokušajte ponovo za nekoliko sekundi.',
  ],

  // Size values and their standard groups
  [
    /^Cannot rename a value assigned to a size filter group\.?$/i,
    () => 'Veličina koja je povezana u grupu ne može se preimenovati.',
  ],
  [
    /^Size value not found or inactive:\s*(.+)$/i,
    (id) => `Veličina nije pronađena ili više nije aktivna: ${id}`,
  ],
  [
    /^Choose a different reference size\.?$/i,
    () => 'Izaberite drugu veličinu. Veličina se ne može povezati sama sa sobom.',
  ],
  [
    /^Both values must belong to the same size attribute\.?$/i,
    () => 'Obje vrijednosti moraju pripadati istom atributu veličine.',
  ],
  [
    /^The size already belongs to a different filter group\.?$/i,
    () => 'Ova veličina već pripada drugoj grupi. Povezivanje se ne može promijeniti.',
  ],
  [
    /^A label is required when creating a filter group\.?$/i,
    () => 'Unesite oznaku za kupca. Obavezna je kada izabrana veličina još nema grupu.',
  ],
  [
    /^The reference size is already associated with a filter group\.?$/i,
    () => 'Izabrana veličina je već vezana za grupu. Osvježite podatke i pokušajte ponovo.',
  ],
  [
    /^The supplied label does not match the existing filter group\.?$/i,
    () => 'Oznaka se ne podudara s oznakom postojeće grupe.',
  ],
];

/** Reason phrases and framework defaults that say nothing about what went wrong. */
const GENERIC_TEXTS = new Set([
  'ok',
  'bad request',
  'unauthorized',
  'forbidden',
  'not found',
  'method not allowed',
  'conflict',
  'payload too large',
  'unsupported media type',
  'unprocessable entity',
  'internal server error',
  'bad gateway',
  'service unavailable',
  'gateway timeout',
  'unknown error',
  'no message available',
]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

/** Trimmed text worth showing, or null for empty, generic and non-message content. */
function usableText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  if (!text) return null;

  const lower = text.toLowerCase();
  // Angular's own description of a failed request, not a backend message.
  if (lower.startsWith('http failure')) return null;
  if (GENERIC_TEXTS.has(lower.replace(/\.$/, ''))) return null;
  // An HTML error page from a proxy in front of the backend.
  if (text.startsWith('<')) return null;
  return text;
}

function translate(text: string): string {
  for (const [pattern, translated] of TRANSLATIONS) {
    const match = pattern.exec(text);
    if (match) return translated(...match.slice(1).map((value) => value.trim()));
  }
  return text;
}

function messageFromObject(body: Record<string, unknown>): string | null {
  const values = Object.values(body);

  // A field -> message map holds nothing but strings. Spring's default error object carries a
  // numeric status, so its timestamp and path are never read as messages.
  if (values.length > 0 && values.every((value) => typeof value === 'string')) {
    const messages = values
      .map(usableText)
      .filter((text): text is string => text !== null)
      .map(translate);
    return messages.length > 0 ? messages.join(' ') : null;
  }

  const message = usableText(body['message']);
  return message ? translate(message) : null;
}

function messageFromBody(body: unknown): string | null {
  if (typeof body === 'string') {
    // A request made with responseType 'text' delivers a JSON error body unparsed.
    if (body.trimStart().startsWith('{')) {
      try {
        const parsed = asRecord(JSON.parse(body));
        if (parsed) return messageFromObject(parsed);
      } catch {
        // Not JSON after all: fall through and treat it as text.
      }
    }
    const text = usableText(body);
    return text ? translate(text) : null;
  }

  const record = asRecord(body);
  return record ? messageFromObject(record) : null;
}

/**
 * Message for a failed admin request: connection and permission problems first, then the backend's
 * own text (translated when known), then `fallback`.
 */
export function adminApiErrorMessage(err: unknown, fallback: string): string {
  const root = asRecord(err);
  const status = typeof root?.['status'] === 'number' ? root['status'] : null;

  if (status === 0) return SERVER_UNREACHABLE;
  if (status === 401 || status === 403) return NOT_ALLOWED;

  const fromBody = messageFromBody(root?.['error']);
  if (fromBody) return fromBody;

  // Without a status the request never left the browser, e.g. the API service found no token.
  // Its message is written for the administrator already.
  if (status === null) {
    const direct = usableText(root?.['message']);
    if (direct) return translate(direct);
  }

  return fallback;
}
