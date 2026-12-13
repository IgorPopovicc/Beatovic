import { HttpErrorResponse } from '@angular/common/http';

import { adminApiErrorMessage } from './admin-api-error';

const FALLBACK = 'Snimanje nije uspjelo.';

function httpError(status: number, error?: unknown, statusText = 'Error'): HttpErrorResponse {
  return new HttpErrorResponse({ status, statusText, error, url: '/api/products/admin/variants' });
}

function message(status: number, error?: unknown): string {
  return adminApiErrorMessage(httpError(status, error), FALLBACK);
}

describe('adminApiErrorMessage', () => {
  describe('where the text comes from', () => {
    it('shows an unknown plain-text body exactly as the backend sent it', () => {
      expect(message(400, 'Variant cannot be saved on a Sunday.')).toBe(
        'Variant cannot be saved on a Sunday.',
      );
      expect(message(500, '  Nešto sasvim novo  ')).toBe('Nešto sasvim novo');
    });

    it('joins the messages of a bean-validation map and translates the known ones', () => {
      expect(message(400, { price: 'Price must not be negative' })).toBe(
        'Cijena ne može biti negativna.',
      );
      expect(message(400, { price: 'Price must not be negative', attributes: 'must not be empty' })).toBe(
        'Cijena ne može biti negativna. must not be empty',
      );
    });

    it('reads a validation map that arrived as unparsed JSON text', () => {
      expect(message(400, '{"price":"Price must not be negative"}')).toBe(
        'Cijena ne može biti negativna.',
      );
      expect(message(400, '{ not json')).toBe('{ not json');
    });

    it('never reads the timestamp, reason phrase or path of the Spring default error object', () => {
      const springDefault = {
        timestamp: '2026-12-13T10:15:30.000+00:00',
        status: 500,
        error: 'Internal Server Error',
        path: '/api/products/admin/variants',
      };
      expect(message(500, springDefault)).toBe(FALLBACK);
      expect(message(400, { ...springDefault, status: 400, error: 'Bad Request', message: 'Bad Request' })).toBe(
        FALLBACK,
      );
      expect(
        message(500, { ...springDefault, message: 'Duplicate size attribute value: 41.1/3' }),
      ).toBe('Veličina 41.1/3 je već dodijeljena ovom modelu.');
    });

    it('ignores generic framework texts wherever they appear', () => {
      expect(message(400, 'Bad Request')).toBe(FALLBACK);
      expect(message(400, { error: 'Bad Request', message: 'No message available' })).toBe(FALLBACK);
      expect(message(502, '<html><body><h1>502 Bad Gateway</h1></body></html>')).toBe(FALLBACK);
    });

    it('falls back when Angular has nothing but its own "Http failure response" text', () => {
      const err = httpError(500, null, 'Internal Server Error');
      expect(err.message).toContain('Http failure response');
      expect(adminApiErrorMessage(err, FALLBACK)).toBe(FALLBACK);

      expect(adminApiErrorMessage({ message: 'Http failure response for /api/x: 500 OK' }, FALLBACK)).toBe(
        FALLBACK,
      );
      expect(message(500, '')).toBe(FALLBACK);
      expect(message(500, '   ')).toBe(FALLBACK);
    });

    it('falls back for values that are not an error object', () => {
      expect(adminApiErrorMessage(null, FALLBACK)).toBe(FALLBACK);
      expect(adminApiErrorMessage(undefined, FALLBACK)).toBe(FALLBACK);
      expect(adminApiErrorMessage('boom', FALLBACK)).toBe(FALLBACK);
      expect(adminApiErrorMessage({}, FALLBACK)).toBe(FALLBACK);
    });

    it('keeps the message of an error raised before any request was sent', () => {
      expect(adminApiErrorMessage(new Error('Nema tokena. Prijavite se kao admin.'), FALLBACK)).toBe(
        'Nema tokena. Prijavite se kao admin.',
      );
    });
  });

  describe('connection and permission', () => {
    it('reports an unreachable server for status 0, whatever the body is', () => {
      const expected = 'Server nije dostupan. Provjerite vezu i pokušajte ponovo.';
      expect(message(0)).toBe(expected);
      expect(message(0, new ProgressEvent('error'))).toBe(expected);
      expect(message(0, 'Duplicate size attribute value: 41.1/3')).toBe(expected);
    });

    it('reports missing permission for 401 and 403 before reading the body', () => {
      const expected = 'Nemate dozvolu za ovu akciju. Prijavite se ponovo.';
      expect(message(401)).toBe(expected);
      expect(message(401, 'Bad credentials')).toBe(expected);
      expect(message(403, 'User does not have admin privileges')).toBe(expected);
    });
  });

  describe('translated backend texts', () => {
    it('translates both duplicate-size rejections and keeps the size', () => {
      expect(message(400, 'Duplicate size attribute value: 41.1/3')).toBe(
        'Veličina 41.1/3 je već dodijeljena ovom modelu.',
      );
      expect(message(400, 'Duplicate size attribute value: 41,1/3')).toBe(
        'Veličina 41,1/3 je već dodijeljena ovom modelu.',
      );
      expect(message(400, 'Duplicate size attribute values are not allowed.')).toBe(
        'Ista veličina je navedena više puta. Svaku veličinu dodajte samo jednom.',
      );
    });

    it('translates the remaining variant form rejections', () => {
      expect(message(400, 'Only one color attribute is allowed per variant.')).toBe(
        'Model može imati samo jednu boju.',
      );
      expect(
        message(400, 'POL must reference a value of the POL attribute and cannot have stock quantity.'),
      ).toBe('Pol mora biti vrijednost atributa POL i ne može imati količinu.');
      expect(message(400, 'Display image name must be provided when uploading images.')).toBe(
        'Uz nove slike unesite naziv početne slike.',
      );
      expect(message(500, 'Attribute value not found')).toBe(
        'Izabrana vrijednost atributa nije pronađena ili više nije aktivna.',
      );
      expect(message(500, 'Attribute not found')).toBe('Atribut nije pronađen ili više nije aktivan.');
      expect(
        message(409, 'Data has been modified by another process. Please refresh and try again.'),
      ).toBe('Podaci su u međuvremenu izmijenjeni. Osvježite stranicu i pokušajte ponovo.');
      expect(
        message(503, 'The product is currently being updated. Please try again in a few seconds.'),
      ).toBe('Proizvod se trenutno ažurira. Pokušajte ponovo za nekoliko sekundi.');
    });

    it('keeps the SKU, id or id list the backend names', () => {
      expect(message(409, 'Cannot create variant, variant with SKU: ABC-01 already exists')).toBe(
        'Model sa SKU oznakom ABC-01 već postoji.',
      );
      expect(
        message(404, 'Cannot create variant, product with provided id: p-1 not found or is not active'),
      ).toBe('Proizvod nije pronađen ili više nije aktivan: p-1');
      expect(
        message(
          404,
          'Cannot update variant, product variant with provided id: v-1 not found or is not active',
        ),
      ).toBe('Model nije pronađen ili više nije aktivan: v-1');
      expect(
        message(500, 'Some of provided discounts not found or not active with ids: [d-1, d-2]'),
      ).toBe('Neki izabrani popusti nisu pronađeni ili više nisu aktivni: [d-1, d-2]');
      expect(
        message(
          400,
          'Cannot delete variant discount association, not found or already inactive for variantId: v-1 and discountId: d-1',
        ),
      ).toBe('Popust je već uklonjen s ovog modela ili više nije aktivan (model: v-1, popust: d-1).');
      expect(
        message(404, 'Cannot deactivate, image with id: i-1 not found or already deactivated'),
      ).toBe('Slika nije pronađena ili je već uklonjena: i-1');
    });

    it('translates the rename rejection of a grouped size', () => {
      expect(message(400, 'Cannot rename a value assigned to a size filter group.')).toBe(
        'Veličina koja je povezana u grupu ne može se preimenovati.',
      );
    });

    it('translates a missing size value and keeps its id', () => {
      expect(
        message(404, 'Size value not found or inactive: 3f2b0c1e-0000-4000-8000-000000000001'),
      ).toBe('Veličina nije pronađena ili više nije aktivna: 3f2b0c1e-0000-4000-8000-000000000001');
    });

    it('translates the other six filter-group rejections', () => {
      const cases: Record<string, string> = {
        'Choose a different reference size.':
          'Izaberite drugu veličinu. Veličina se ne može povezati sama sa sobom.',
        'Both values must belong to the same size attribute.':
          'Obje vrijednosti moraju pripadati istom atributu veličine.',
        'The size already belongs to a different filter group.':
          'Ova veličina već pripada drugoj grupi. Povezivanje se ne može promijeniti.',
        'A label is required when creating a filter group.':
          'Unesite oznaku za kupca. Obavezna je kada izabrana veličina još nema grupu.',
        'The reference size is already associated with a filter group.':
          'Izabrana veličina je već vezana za grupu. Osvježite podatke i pokušajte ponovo.',
        'The supplied label does not match the existing filter group.':
          'Oznaka se ne podudara s oznakom postojeće grupe.',
      };

      for (const [backend, expected] of Object.entries(cases)) {
        expect(message(400, backend)).withContext(backend).toBe(expected);
      }
    });

    it('matches a known text without its full stop and in another letter case', () => {
      expect(message(400, 'choose a different reference size')).toBe(
        'Izaberite drugu veličinu. Veličina se ne može povezati sama sa sobom.',
      );
    });
  });
});
