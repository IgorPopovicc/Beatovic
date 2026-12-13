import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { Subject, of, throwError } from 'rxjs';

import { AdminAttributesApi } from '../../../../../core/admin-api/admin-attributes-api';
import { AttributeValueDTO } from '../../../../../core/admin-api/admin-products.models';
import { AdminSizeGroupLink } from './admin-size-group-link';

const CONFLICT_TEXT =
  'Grupa s tom oznakom već postoji. Izaberite veličinu iz te grupe kao istu veličinu.';

function size(id: string, value: string, groupLabel?: string): AttributeValueDTO {
  return {
    id,
    value,
    filterGroupLabel: groupLabel ?? null,
    filterGroupId: groupLabel ? `group-${groupLabel}` : null,
  };
}

describe('AdminSizeGroupLink', () => {
  let fixture: ComponentFixture<AdminSizeGroupLink>;
  let api: jasmine.SpyObj<AdminAttributesApi>;
  let linked: (AttributeValueDTO | null)[];
  let closed: number;

  const host = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const q = <T extends HTMLElement>(selector: string): T | null => host().querySelector<T>(selector);

  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
  }

  async function open(value: AttributeValueDTO, options: AttributeValueDTO[]): Promise<void> {
    fixture.componentRef.setInput('value', value);
    fixture.componentRef.setInput('options', options);
    await settle();
  }

  async function choose(id: string): Promise<void> {
    const select = q<HTMLSelectElement>('select.sgl-select')!;
    select.value = id;
    select.dispatchEvent(new Event('change'));
    await settle();
  }

  async function typeLabel(text: string): Promise<void> {
    const input = q<HTMLInputElement>('input.sgl-label-input')!;
    input.value = text;
    input.dispatchEvent(new Event('input'));
    await settle();
  }

  async function confirm(): Promise<void> {
    q<HTMLInputElement>('input.sgl-confirm')!.click();
    await settle();
  }

  const submitButton = () => q<HTMLButtonElement>('button.sgl-submit')!;

  function pressEscape(): void {
    q('[role="dialog"]')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
  }

  beforeEach(() => {
    api = jasmine.createSpyObj<AdminAttributesApi>('AdminAttributesApi', ['assignSizeFilterGroup']);

    TestBed.configureTestingModule({
      imports: [AdminSizeGroupLink],
      providers: [provideZonelessChangeDetection(), { provide: AdminAttributesApi, useValue: api }],
    });

    fixture = TestBed.createComponent(AdminSizeGroupLink);
    linked = [];
    closed = 0;
    fixture.componentInstance.linked.subscribe((v) => linked.push(v));
    fixture.componentInstance.closed.subscribe(() => closed++);
  });

  describe('candidates', () => {
    it('never offers the value itself as a reference', async () => {
      const own = size('own', '42');
      await open(own, [own, size('a', '41'), size('b', '43')]);

      const values = Array.from(host().querySelectorAll<HTMLOptionElement>('select option')).map(
        (o) => o.value,
      );
      expect(values).toEqual(['', 'a', 'b']);
    });

    it('shows the original value and the customer label in the option text', async () => {
      const own = size('own', '42');
      await open(own, [size('a', '41.1/3', '41 1/3'), size('b', 'XL')]);

      const texts = Array.from(host().querySelectorAll('select option')).map((o) =>
        o.textContent!.trim(),
      );
      expect(texts).toContain('41.1/3, kupac vidi: 41 1/3');
      expect(texts).toContain('XL, bez grupe');
    });

    it('shows an empty hint when there is no other value', async () => {
      const own = size('own', '42');
      await open(own, [own]);

      expect(q('.sgl-empty')?.textContent).toContain('Nema drugih veličina za povezivanje.');
    });

    it('titles the dialog with the original record', async () => {
      await open(size('own', '41.1/3'), []);

      expect(q('.sgl-title')?.textContent).toContain('Povezivanje veličine 41.1/3');
    });
  });

  describe('preselection', () => {
    it('prefers a grouped value whose label equals the formatted value', async () => {
      const own = size('own', '41.1/3');
      await open(own, [size('plain', '41 1/3'), size('grouped', '41,1/3', '41 1/3')]);

      expect(fixture.componentInstance.referenceId()).toBe('grouped');
      expect(q<HTMLSelectElement>('select.sgl-select')!.value).toBe('grouped');
    });

    it('falls back to an ungrouped value with the same formatted text', async () => {
      const own = size('own', '41.1/3');
      await open(own, [size('other', '40'), size('plain', '41 1/3')]);

      expect(fixture.componentInstance.referenceId()).toBe('plain');
    });

    it('selects nothing when no value matches', async () => {
      const own = size('own', '41.1/3');
      await open(own, [size('other', '40'), size('xl', 'XL', 'XL')]);

      expect(fixture.componentInstance.referenceId()).toBe('');
      expect(q('.sgl-label-input')).toBeNull();
      expect(q('.sgl-group-label')).toBeNull();
    });

    it('keeps the choice of the administrator over the suggestion', async () => {
      const own = size('own', '41.1/3');
      await open(own, [size('plain', '41 1/3'), size('other', '40')]);

      await choose('other');

      expect(fixture.componentInstance.referenceId()).toBe('other');
    });
  });

  describe('label', () => {
    it('shows an editable, prefilled label field for an ungrouped reference', async () => {
      const own = size('own', '41.1/3');
      await open(own, [size('plain', '41 1/3')]);

      const input = q<HTMLInputElement>('input.sgl-label-input')!;
      expect(input.value).toBe('41 1/3');
      expect(q('.sgl-group-label')).toBeNull();

      await typeLabel('Moja oznaka');
      expect(q<HTMLInputElement>('input.sgl-label-input')!.value).toBe('Moja oznaka');
    });

    it('shows the group label read-only for a grouped reference', async () => {
      const own = size('own', '41.1/3');
      await open(own, [size('grouped', '41,1/3', '41 1/3')]);

      expect(q('input.sgl-label-input')).toBeNull();
      expect(q('p.sgl-group-label')?.textContent).toContain('Oznaka za kupca: 41 1/3');
    });

    it('blocks submit and explains when the label equals an existing group, ignoring case', async () => {
      const own = size('own', '42');
      await open(own, [size('plain', '42.0'), size('xl', 'Veliki', 'Extra Large')]);
      await choose('plain');
      await confirm();
      expect(submitButton().disabled).toBeFalse();

      await typeLabel('  extra LARGE ');

      expect(q('.sgl-field-err')?.textContent?.trim()).toBe(CONFLICT_TEXT);
      expect(q('input.sgl-label-input')!.getAttribute('aria-invalid')).toBe('true');
      expect(submitButton().disabled).toBeTrue();
    });

    it('disables submit without a message when the label is empty', async () => {
      const own = size('own', '42');
      await open(own, [size('plain', '42.0')]);
      await confirm();

      await typeLabel('   ');

      expect(submitButton().disabled).toBeTrue();
      expect(q('.sgl-field-err')).toBeNull();
    });
  });

  describe('confirmation checkbox', () => {
    it('gates the submit button', async () => {
      const own = size('own', '42');
      await open(own, [size('grouped', '42.0', '42')]);

      expect(submitButton().disabled).toBeTrue();
      await confirm();
      expect(submitButton().disabled).toBeFalse();
      await confirm();
      expect(submitButton().disabled).toBeTrue();
    });

    it('keeps submit disabled until a reference is chosen', async () => {
      const own = size('own', 'XL');
      await open(own, [size('a', '40')]);

      await confirm();

      expect(submitButton().disabled).toBeTrue();
    });
  });

  describe('submit payload', () => {
    it('sends only the reference id for a grouped reference', async () => {
      api.assignSizeFilterGroup.and.returnValue(of(null));
      const own = size('own', '42');
      await open(own, [size('grouped', '42.0', '42')]);
      await confirm();

      submitButton().click();

      expect(api.assignSizeFilterGroup).toHaveBeenCalledOnceWith('own', {
        referenceValueId: 'grouped',
      });
      const body = api.assignSizeFilterGroup.calls.mostRecent().args[1];
      expect('label' in body).toBeFalse();
    });

    it('sends the trimmed label for an ungrouped reference', async () => {
      api.assignSizeFilterGroup.and.returnValue(of(null));
      const own = size('own', '42');
      await open(own, [size('plain', '42.0')]);
      await typeLabel('  42 EU ');
      await confirm();

      submitButton().click();

      expect(api.assignSizeFilterGroup).toHaveBeenCalledOnceWith('own', {
        referenceValueId: 'plain',
        label: '42 EU',
      });
    });

    it('sends the prefilled label when it is left unchanged', async () => {
      api.assignSizeFilterGroup.and.returnValue(of(null));
      const own = size('own', '41.1/3');
      await open(own, [size('plain', '41 1/3')]);
      await confirm();

      submitButton().click();

      expect(api.assignSizeFilterGroup).toHaveBeenCalledOnceWith('own', {
        referenceValueId: 'plain',
        label: '41 1/3',
      });
    });
  });

  describe('result', () => {
    it('emits linked with the returned value', async () => {
      const result = size('own', '42', '42');
      api.assignSizeFilterGroup.and.returnValue(of(result));
      await open(size('own', '42'), [size('grouped', '42.0', '42')]);
      await confirm();

      submitButton().click();
      await settle();

      expect(linked).toEqual([result]);
      expect(closed).toBe(0);
    });

    it('shows the translated backend text and keeps the dialog open on failure', async () => {
      api.assignSizeFilterGroup.and.returnValue(
        throwError(
          () =>
            new HttpErrorResponse({
              status: 400,
              error: 'The size already belongs to a different filter group.',
            }),
        ),
      );
      await open(size('own', '42'), [size('grouped', '42.0', '42')]);
      await confirm();

      submitButton().click();
      await settle();

      const alert = q('[role="alert"]');
      expect(alert?.textContent?.trim()).toBe(
        'Ova veličina već pripada drugoj grupi. Povezivanje se ne može promijeniti.',
      );
      expect(q('[role="dialog"]')).not.toBeNull();
      expect(linked).toEqual([]);
      expect(closed).toBe(0);
      expect(submitButton().disabled).toBeFalse();
    });

    it('clears the error when another reference is chosen', async () => {
      api.assignSizeFilterGroup.and.returnValue(
        throwError(() => new HttpErrorResponse({ status: 400, error: 'Bad request' })),
      );
      await open(size('own', '42'), [size('g1', '42.0', '42'), size('g2', '43', '43')]);
      await confirm();
      submitButton().click();
      await settle();
      expect(q('[role="alert"]')?.textContent).toContain(
        'Povezivanje nije uspjelo. Pokušajte ponovo.',
      );

      await choose('g2');

      expect(q('[role="alert"]')).toBeNull();
    });
  });

  describe('closing', () => {
    it('emits closed on Escape', async () => {
      await open(size('own', '42'), [size('a', '41')]);

      pressEscape();

      expect(closed).toBe(1);
    });

    it('emits closed from the cancel button', async () => {
      await open(size('own', '42'), [size('a', '41')]);

      q<HTMLButtonElement>('button.sgl-cancel')!.click();

      expect(closed).toBe(1);
    });

    it('does not emit on Escape or cancel while the request is pending', async () => {
      const pending = new Subject<AttributeValueDTO | null>();
      api.assignSizeFilterGroup.and.returnValue(pending);
      await open(size('own', '42'), [size('grouped', '42.0', '42')]);
      await confirm();

      submitButton().click();
      await settle();
      pressEscape();
      fixture.componentInstance.cancel();

      expect(closed).toBe(0);
      expect(q<HTMLButtonElement>('button.sgl-cancel')!.disabled).toBeTrue();
      expect(submitButton().textContent?.trim()).toBe('Povezivanje...');
    });

    it('stops Escape from reaching the document', async () => {
      const onDocument = jasmine.createSpy('document keydown');
      document.addEventListener('keydown', onDocument);
      fixture.nativeElement.id = 'sgl-host';
      document.body.appendChild(fixture.nativeElement);
      try {
        await open(size('own', '42'), [size('a', '41')]);

        pressEscape();

        expect(onDocument).not.toHaveBeenCalled();
      } finally {
        document.removeEventListener('keydown', onDocument);
        fixture.nativeElement.remove();
      }
    });

    it('closes on a click on the backdrop but not inside the dialog', async () => {
      await open(size('own', '42'), [size('a', '41')]);

      q('.sgl-title')!.click();
      expect(closed).toBe(0);

      q<HTMLElement>('.sgl-backdrop')!.click();
      expect(closed).toBe(1);
    });
  });
});
