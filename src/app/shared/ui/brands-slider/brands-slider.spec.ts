import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { BrandsSlider } from './brands-slider';
import { CatalogApiService } from '../../../core/api/catalog-api.sevice';
import { of } from 'rxjs';

describe('BrandsSlider', () => {
  let component: BrandsSlider;
  let fixture: ComponentFixture<BrandsSlider>;
  let getCategoryValuesByName: jasmine.Spy;

  beforeEach(async () => {
    getCategoryValuesByName = jasmine.createSpy().and.returnValue(
      of({
        categoryId: 'brand-category',
        values: [
          { id: 'brand-1', value: 'Nike' },
          { id: 'brand-2', value: 'Adidas' },
          { id: 'brand-3', value: 'Puma' },
        ],
      }),
    );

    await TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideZonelessChangeDetection(),
        {
          provide: CatalogApiService,
          useValue: {
            getCategoryValuesByName,
          },
        },
      ],
      imports: [BrandsSlider],
    }).compileComponents();

    fixture = TestBed.createComponent(BrandsSlider);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('renders the API order once in static grid mode and links each brand to its own products', () => {
    fixture.componentRef.setInput('layout', 'grid');
    fixture.detectChanges();

    const page = fixture.nativeElement as HTMLElement;
    const links = Array.from(page.querySelectorAll<HTMLAnchorElement>('.logos__grid .brand-link'));

    expect(getCategoryValuesByName).toHaveBeenCalledOnceWith('BREND');
    expect(links.map((link) => link.textContent?.trim())).toEqual(['Nike', 'Adidas', 'Puma']);
    links.forEach((link, index) => {
      const destination = new URL(link.href);
      expect(destination.pathname).toBe('/products');
      // Text search does not look at the brand, so the link pins the brand category value.
      expect(destination.searchParams.get('q')).toBeNull();
      expect(JSON.parse(destination.searchParams.get('icf') ?? 'null')).toEqual({
        'brand-category': [['brand-1', 'brand-2', 'brand-3'][index]],
      });
    });
    expect(page.querySelector('.logos__marquee')).toBeNull();
  });

  it('makes both copies of the marquee clickable and keeps the second out of the tab order', () => {
    const page = fixture.nativeElement as HTMLElement;
    const copies = Array.from(page.querySelectorAll<HTMLElement>('.marquee__logos'));
    expect(copies.length).toBe(2);

    for (const copy of copies) {
      const links = Array.from(copy.querySelectorAll<HTMLAnchorElement>('a.brand-link'));
      expect(links.length).toBe(3);
      expect(new URL(links[1].href).pathname).toBe('/products');
      expect(JSON.parse(new URL(links[1].href).searchParams.get('icf') ?? 'null')).toEqual({
        'brand-category': ['brand-2'],
      });
    }

    expect(copies[1].getAttribute('aria-hidden')).toBe('true');
    const repeated = Array.from(copies[1].querySelectorAll<HTMLAnchorElement>('a.brand-link'));
    expect(repeated.every((link) => link.tabIndex === -1)).toBeTrue();
  });

  it('shows brand values with the same name once and sends all of their ids', () => {
    getCategoryValuesByName.and.returnValue(
      of({
        categoryId: 'brand-category',
        values: [
          { id: 'brand-1', value: 'NIKE', displayValue: 'Nike' },
          { id: 'brand-9', value: 'NIKE_OLD', displayValue: 'nike' },
        ],
      }),
    );
    const other = TestBed.createComponent(BrandsSlider);
    other.componentRef.setInput('layout', 'grid');
    other.detectChanges();

    const links = Array.from(
      (other.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>('.logos__grid a'),
    );
    expect(links.map((link) => link.textContent?.trim())).toEqual(['Nike']);
    expect(JSON.parse(new URL(links[0].href).searchParams.get('icf') ?? 'null')).toEqual({
      'brand-category': ['brand-1', 'brand-9'],
    });
  });
});
