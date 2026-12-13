import {
  ActivatedRoute,
  convertToParamMap,
  Event,
  NavigationEnd,
  NavigationStart,
  provideRouter,
  Router,
  Scroll,
} from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { ViewportScroller } from '@angular/common';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { BehaviorSubject, Observable, of, Subject, throwError } from 'rxjs';

import { ProductsApiService } from '../../core/api/products-api.service';
import { CatalogApiService } from '../../core/api/catalog-api.sevice';
import { ProductSearchResponse, ProductsSearchRequest } from '../../core/api/catalog.models';
import { Products, visiblePageRange } from './products';

const SIZE_ATTRIBUTE_ID = 'size-attribute-id';

type SizeFacetValue = {
  id: string;
  value: string;
  count?: number;
  // Ids of original values that the backend keeps in this option's group.
  memberIds?: string[];
};

// Stands in for POST /products/search with one size facet, named as the backend names it. An
// option is marked selected the way the backend marks it: its own id was sent, or the id of an
// original value of its group.
function sizeFacetBackend(
  values: SizeFacetValue[],
): (body: ProductsSearchRequest) => Observable<ProductSearchResponse> {
  return (body) => {
    const sent = body.attributeFilters?.[SIZE_ATTRIBUTE_ID] ?? [];
    return of({
      variants: [],
      availableCategories: [],
      availableAttributes: [
        {
          id: SIZE_ATTRIBUTE_ID,
          name: 'VELIČINA',
          values: values.map((option) => ({
            id: option.id,
            value: option.value,
            count: option.count ?? 1,
            alreadySelected: [option.id, ...(option.memberIds ?? [])].some((id) =>
              sent.includes(id),
            ),
          })),
        },
      ],
      totalResults: 48,
    });
  };
}

function sizePills(fixture: ComponentFixture<Products>): HTMLButtonElement[] {
  fixture.detectChanges();
  return Array.from(
    (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.size-pill'),
  );
}

function sizePillLabels(fixture: ComponentFixture<Products>): string[] {
  return sizePills(fixture).map((pill) => String(pill.textContent).trim());
}

function sizePill(fixture: ComponentFixture<Products>, label: string): HTMLButtonElement {
  const pill = sizePills(fixture).find((button) => String(button.textContent).trim() === label);
  if (!pill) throw new Error(`Size pill "${label}" is not rendered.`);
  return pill;
}

describe('visiblePageRange', () => {
  it('keeps five pages visible and shifts the window at both boundaries', () => {
    expect(visiblePageRange(1, 10)).toEqual([1, 2, 3, 4, 5]);
    expect(visiblePageRange(2, 10)).toEqual([1, 2, 3, 4, 5]);
    expect(visiblePageRange(5, 10)).toEqual([3, 4, 5, 6, 7]);
    expect(visiblePageRange(9, 10)).toEqual([6, 7, 8, 9, 10]);
    expect(visiblePageRange(10, 10)).toEqual([6, 7, 8, 9, 10]);
  });

  it('shows every valid page when five or fewer pages exist', () => {
    expect(visiblePageRange(1, 1)).toEqual([1]);
    expect(visiblePageRange(2, 4)).toEqual([1, 2, 3, 4]);
    expect(visiblePageRange(3, 5)).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('Products', () => {
  let component: Products;
  let fixture: ComponentFixture<Products>;
  let productsApi: jasmine.SpyObj<ProductsApiService>;
  let viewportScroller: jasmine.SpyObj<ViewportScroller>;

  beforeEach(async () => {
    productsApi = jasmine.createSpyObj<ProductsApiService>('ProductsApiService', ['search']);
    productsApi.search.and.returnValue(
      of({
        variants: [],
        availableCategories: [],
        availableAttributes: [],
        totalResults: 48,
      }),
    );
    viewportScroller = jasmine.createSpyObj<ViewportScroller>('ViewportScroller', [
      'scrollToPosition',
    ]);

    await TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideZonelessChangeDetection(),
        {
          provide: ProductsApiService,
          useValue: productsApi,
        },
        { provide: ViewportScroller, useValue: viewportScroller },
      ],
      imports: [Products],
    }).compileComponents();

    fixture = TestBed.createComponent(Products);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('restores the router scroll position only after asynchronous listing content renders', async () => {
    const events = TestBed.inject(Router).events as Subject<Event>;
    viewportScroller.scrollToPosition.calls.reset();
    component.loading.set(true);
    events.next(
      new Scroll(new NavigationEnd(2, '/products?page=5', '/products?page=5'), [0, 900], null),
    );
    fixture.detectChanges();
    await fixture.whenStable();
    expect(viewportScroller.scrollToPosition).not.toHaveBeenCalled();

    component.loading.set(false);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(viewportScroller.scrollToPosition).toHaveBeenCalledOnceWith([0, 900]);

    component.loading.set(true);
    events.next(new Scroll(new NavigationEnd(3, '/products', '/products'), [0, 400], null));
    events.next(new NavigationStart(4, '/product/a'));
    component.loading.set(false);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(viewportScroller.scrollToPosition).toHaveBeenCalledTimes(1);
  });

  it('defaults storefront search to recommended priority sorting', () => {
    expect(productsApi.search.calls.mostRecent().args[0]).toEqual(
      jasmine.objectContaining({ sortBy: 'PRIORITY', sortOrder: 'DESC' }),
    );
  });

  it('maps all customer-facing sort choices to the backend contract', () => {
    const cases = [
      ['preporucujemo', 'PRIORITY', 'DESC'],
      ['naziv_az', 'NAME', 'ASC'],
      ['naziv_za', 'NAME', 'DESC'],
      ['cijena_rastuce', 'PRICE', 'ASC'],
      ['cijena_opadajuce', 'PRICE', 'DESC'],
    ] as const;

    for (const [key, sortBy, sortOrder] of cases) {
      component.setSort(key);
      expect(productsApi.search.calls.mostRecent().args[0]).toEqual(
        jasmine.objectContaining({ sortBy, sortOrder }),
      );
    }
  });

  it('scrolls to absolute top only after an intentional new catalog page loads', () => {
    viewportScroller.scrollToPosition.calls.reset();

    component.goPage(2);

    expect(productsApi.search.calls.mostRecent().args[0].page).toBe(1);
    expect(viewportScroller.scrollToPosition).toHaveBeenCalledOnceWith([0, 0]);
    component.goPage(2);
    expect(viewportScroller.scrollToPosition).toHaveBeenCalledTimes(1);
  });

  it('uses existing pagination from the top control and cannot go below page one', () => {
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const previous = (fixture.nativeElement as HTMLElement)
      .querySelector<HTMLButtonElement>('.page-previous')!;
    const initialRequests = productsApi.search.calls.count();
    expect(previous.disabled).toBeTrue();
    previous.click();
    expect(productsApi.search.calls.count()).toBe(initialRequests);

    component.goPage(2);
    fixture.detectChanges();
    navigate.calls.reset();
    productsApi.search.calls.reset();
    previous.click();
    fixture.detectChanges();
    expect(component.page()).toBe(1);
    expect(productsApi.search).toHaveBeenCalledTimes(1);
    expect(productsApi.search.calls.mostRecent().args[0].page).toBe(0);
    expect(navigate).toHaveBeenCalledOnceWith([], jasmine.objectContaining({
      queryParams: jasmine.objectContaining({ page: null }), queryParamsHandling: 'merge',
    }));
    expect(previous.disabled).toBeTrue();

    component.goPage(2);
    component.loading.set(true);
    fixture.detectChanges();
    expect(previous.disabled).toBeTrue();
  });

  it('navigates directly with numeric buttons and ignores the already active page', () => {
    const navigateSpy = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    productsApi.search.and.returnValue(
      of({
        variants: [],
        availableCategories: [],
        availableAttributes: [],
        totalResults: 240,
      }),
    );
    component.response.set({
      variants: [],
      availableCategories: [],
      availableAttributes: [],
      totalResults: 240,
    });

    fixture.detectChanges();
    const pageFiveButton = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.page-number'),
    ).find((button) => button.textContent?.trim() === '5');
    pageFiveButton?.click();

    expect(productsApi.search.calls.mostRecent().args[0].page).toBe(4);
    expect(component.visiblePages()).toEqual([3, 4, 5, 6, 7]);
    expect(navigateSpy).toHaveBeenCalledOnceWith(
      [],
      jasmine.objectContaining({
        queryParams: jasmine.objectContaining({ page: 5 }),
        queryParamsHandling: 'merge',
      }),
    );
    const requestCount = productsApi.search.calls.count();

    fixture.detectChanges();
    const activePage = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      '.page-number.active',
    );
    expect(activePage?.textContent?.trim()).toBe('5');
    expect(activePage?.getAttribute('aria-current')).toBe('page');

    activePage?.click();
    expect(productsApi.search.calls.count()).toBe(requestCount);
  });

  it('disables previous and next arrows at their respective boundaries', () => {
    const root = fixture.nativeElement as HTMLElement;
    let previous = root.querySelector<HTMLButtonElement>('[aria-label="Prethodna stranica"]');
    let next = root.querySelector<HTMLButtonElement>('[aria-label="Sljedeća stranica"]');

    expect(previous?.disabled).toBeTrue();
    expect(next?.disabled).toBeFalse();

    component.goPage(2);
    fixture.detectChanges();
    previous = root.querySelector<HTMLButtonElement>('[aria-label="Prethodna stranica"]');
    next = root.querySelector<HTMLButtonElement>('[aria-label="Sljedeća stranica"]');

    expect(previous?.disabled).toBeFalse();
    expect(next?.disabled).toBeTrue();
  });

  it('renders only safe BOJA hex values and submits selected color IDs', () => {
    component.response.set({
      variants: [],
      availableCategories: [],
      availableAttributes: [
        {
          id: 'color-group',
          name: 'BOJA',
          values: [
            { id: 'black', value: '#000000', count: 4, alreadySelected: false },
            { id: 'mix', value: '#000000,#FFFFFF', count: 2, alreadySelected: false },
            { id: 'unsafe', value: 'red;url(javascript:1)', count: 1, alreadySelected: false },
          ],
        },
      ],
      totalResults: 0,
    });

    expect(component.availableColors().map((color) => color.id)).toEqual(['black', 'mix']);
    component.toggleColor('black');
    expect(productsApi.search.calls.mostRecent().args[0].attributeFilters).toEqual({
      'color-group': ['black'],
    });
  });

  describe('size filter', () => {
    const sentSizeFilters = () => productsApi.search.calls.mostRecent().args[0].attributeFilters;

    function showSizes(values: SizeFacetValue[]): void {
      productsApi.search.and.callFake(sizeFacetBackend(values));
      component.retryLoad();
    }

    it('sends the id of a size facet option unchanged under the facet attribute id', () => {
      showSizes([
        { id: 'size-group-41-third', value: '41 1/3', count: 12 },
        { id: 'size-value-42', value: '42', count: 5 },
      ]);

      sizePill(fixture, '41 1/3').click();

      expect(sentSizeFilters()).toEqual({ [SIZE_ATTRIBUTE_ID]: ['size-group-41-third'] });
    });

    it('shows two spellings of one size as a single pill that switches both ids together', () => {
      showSizes([
        { id: 'g1', value: '43 1/3' },
        { id: 'r1', value: '43,1/3' },
      ]);

      expect(sizePillLabels(fixture)).toEqual(['43 1/3']);
      expect(sizePill(fixture, '43 1/3').getAttribute('aria-pressed')).toBe('false');

      sizePill(fixture, '43 1/3').click();

      expect(sentSizeFilters()).toEqual({
        [SIZE_ATTRIBUTE_ID]: jasmine.arrayWithExactContents(['g1', 'r1']),
      });
      expect(sizePill(fixture, '43 1/3').classList).toContain('active');
      expect(sizePill(fixture, '43 1/3').getAttribute('aria-pressed')).toBe('true');

      sizePill(fixture, '43 1/3').click();

      expect(sentSizeFilters()).toBeUndefined();
      expect(sizePill(fixture, '43 1/3').classList).not.toContain('active');
    });

    it('keeps the larger count of a merged size instead of adding the counts up', () => {
      showSizes([
        { id: 'g1', value: '43 1/3', count: 7 },
        { id: 'r1', value: '43,1/3', count: 3 },
      ]);
      expect(component.availableSizes().map((size) => size.count)).toEqual([7]);
      expect(component.availableSizes()[0].ids).toEqual(['g1', 'r1']);

      // The larger count wins wherever it stands in the response.
      showSizes([
        { id: 'r1', value: '43,1/3', count: 3 },
        { id: 'g1', value: '43 1/3', count: 7 },
      ]);
      expect(component.availableSizes().map((size) => size.count)).toEqual([7]);
    });

    it('orders size pills by value, with ranges and letter sizes after the numbers', () => {
      showSizes(
        ['44', 'XL', '43 1/3', '134-140', '43', '42 2/3', '43.5'].map((value) => ({
          id: `id-${value}`,
          value,
        })),
      );

      expect(sizePillLabels(fixture)).toEqual([
        '42 2/3',
        '43',
        '43 1/3',
        '43.5',
        '44',
        '134-140',
        'XL',
      ]);
    });

    it('never shows the raw decimal of a size the backend has not grouped', () => {
      showSizes([
        { id: 'raw-43-third', value: '43.3333333333333' },
        { id: 'raw-44-two-thirds', value: '44.6666666666667' },
      ]);

      expect(sizePillLabels(fixture)).toEqual(['43 1/3', '44 2/3']);
      const filters = (fixture.nativeElement as HTMLElement).querySelector('.filters');
      const filterText = String(filters?.textContent);
      expect(filterText).toContain('43 1/3');
      expect(filterText).toContain('44 2/3');
      expect(filterText).not.toContain('43.3333333333333');
      expect(filterText).not.toContain('44.6666666666667');

      // Only the text changes: the request still carries the id of the original value.
      sizePill(fixture, '44 2/3').click();
      expect(sentSizeFilters()).toEqual({ [SIZE_ATTRIBUTE_ID]: ['raw-44-two-thirds'] });
    });
  });
});

describe('Products URL state restoration', () => {
  it('passes menu filters to initial search and preserves them through pagination, sorting and reset', async () => {
    const football = { 'sport-runtime-id': ['football-runtime-id'] };
    const colmar = { 'brand-runtime-id': ['colmar-runtime-id'] };
    const queryParams = new BehaviorSubject(convertToParamMap({ icf: JSON.stringify(football) }));
    const productsApi = jasmine.createSpyObj<ProductsApiService>('ProductsApiService', ['search']);
    productsApi.search.and.returnValue(of({
      variants: [], availableCategories: [], availableAttributes: [], totalResults: 500,
    }));
    await TestBed.configureTestingModule({
      imports: [Products],
      providers: [
        provideRouter([]), provideHttpClient(), provideZonelessChangeDetection(),
        { provide: ProductsApiService, useValue: productsApi },
        { provide: ActivatedRoute, useValue: {
          paramMap: of(convertToParamMap({})), queryParamMap: queryParams.asObservable(),
        } },
        { provide: ViewportScroller, useValue: jasmine.createSpyObj('ViewportScroller', ['scrollToPosition']) },
      ],
    }).compileComponents();
    // The heading of a pinned listing reads the category value names: no network in a spec.
    spyOn(TestBed.inject(CatalogApiService), 'getCategoryValues').and.returnValue(of([]));
    const fixture = TestBed.createComponent(Products);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.callFake((_, extras) => {
      queryParams.next(convertToParamMap(Object.fromEntries(
        Object.entries(extras?.queryParams ?? {}).filter(([, value]) => value !== null),
      )));
      return Promise.resolve(true);
    });
    const request = () => productsApi.search.calls.mostRecent().args[0];
    expect(request().initialCategoryFilters).toEqual(football);
    expect(request().categoryFilters).toBeUndefined();
    component.goPage(2);
    expect(request().page).toBe(1);
    expect(request().initialCategoryFilters).toEqual(football);
    expect(productsApi.search.calls.count()).toBe(2);
    component.setSort('cijena_rastuce');
    component.setInStock(true);
    component.resetFilters(false);
    expect(request().initialCategoryFilters).toEqual(football);
    expect(request().hasActiveStock).toBeUndefined();
    expect(navigate.calls.mostRecent().args[1]?.queryParams?.['icf']).toBe(JSON.stringify(football));
    queryParams.next(convertToParamMap({ icf: JSON.stringify(colmar) }));
    expect(request().initialCategoryFilters).toEqual(colmar);
    queryParams.next(convertToParamMap({ icf: JSON.stringify(football) }));
    expect(request().initialCategoryFilters).toEqual(football);
    queryParams.next(convertToParamMap({}));
    expect(request().initialCategoryFilters).toEqual({});
  });

  it('restores page, search, filters, sorting, and price state from query parameters', async () => {
    const productsApi = jasmine.createSpyObj<ProductsApiService>('ProductsApiService', ['search']);
    productsApi.search.and.returnValue(
      of({ variants: [], availableCategories: [], availableAttributes: [], totalResults: 500 }),
    );
    const queryParams = new BehaviorSubject(
      convertToParamMap({
        search: 'patike',
        page: '5',
        sort: 'cijena_rastuce',
        stock: '1',
        sale: '1',
        minPrice: '50',
        maxPrice: '250',
        cf: JSON.stringify({ 'brand-group': ['brand-a'] }),
        af: JSON.stringify({ 'size-group': ['size-42'], 'color-group': ['black'] }),
      }),
    );

    await TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideZonelessChangeDetection(),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap({})),
            queryParamMap: queryParams.asObservable(),
          },
        },
        { provide: ProductsApiService, useValue: productsApi },
        {
          provide: ViewportScroller,
          useValue: jasmine.createSpyObj<ViewportScroller>('ViewportScroller', [
            'scrollToPosition',
          ]),
        },
      ],
      imports: [Products],
    }).compileComponents();

    const fixture = TestBed.createComponent(Products);
    const component = fixture.componentInstance;
    fixture.detectChanges();

    expect(productsApi.search.calls.mostRecent().args[0]).toEqual(
      jasmine.objectContaining({
        searchQuery: 'patike',
        page: 4,
        sortBy: 'PRICE',
        sortOrder: 'ASC',
        hasActiveStock: true,
        hasActiveDiscount: true,
        minPrice: 50,
        maxPrice: 250,
        categoryFilters: { 'brand-group': ['brand-a'] },
        attributeFilters: {
          'size-group': ['size-42'],
          'color-group': ['black'],
        },
      }),
    );
    expect(component.page()).toBe(5);
    expect(component.sortKey()).toBe('cijena_rastuce');

    queryParams.next(convertToParamMap({ search: 'patike', page: '3' }));

    expect(productsApi.search.calls.mostRecent().args[0]).toEqual(
      jasmine.objectContaining({ searchQuery: 'patike', page: 2 }),
    );
    expect(productsApi.search.calls.count()).toBe(2);

    spyOn(TestBed.inject(Router), 'navigate').and.callFake((_, extras) => {
      const navigableParams = Object.fromEntries(
        Object.entries(extras?.queryParams ?? {}).filter(([, value]) => value !== null),
      );
      const nextParamMap = convertToParamMap(navigableParams);
      queryParams.next(nextParamMap);
      return Promise.resolve(true);
    });
    const requestCount = productsApi.search.calls.count();

    component.goPage(5);

    expect(productsApi.search.calls.mostRecent().args[0].page).toBe(4);
    expect(productsApi.search.calls.count()).toBe(requestCount + 1);
  });

  async function restoreSizeFilters(af: Record<string, string[]>, values: SizeFacetValue[]) {
    const productsApi = jasmine.createSpyObj<ProductsApiService>('ProductsApiService', ['search']);
    productsApi.search.and.callFake(sizeFacetBackend(values));

    await TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideZonelessChangeDetection(),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap({})),
            queryParamMap: of(convertToParamMap({ af: JSON.stringify(af) })),
          },
        },
        { provide: ProductsApiService, useValue: productsApi },
        {
          provide: ViewportScroller,
          useValue: jasmine.createSpyObj<ViewportScroller>('ViewportScroller', [
            'scrollToPosition',
          ]),
        },
      ],
      imports: [Products],
    }).compileComponents();

    const fixture = TestBed.createComponent(Products);
    fixture.detectChanges();
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);

    return {
      fixture,
      sentFilters: () => productsApi.search.calls.mostRecent().args[0].attributeFilters,
      urlFilters: () => navigate.calls.mostRecent().args[1]?.queryParams?.['af'],
    };
  }

  for (const heldId of ['g1', 'r1']) {
    it(`shows a merged size as selected when the URL holds only ${heldId} and clears it in one click`, async () => {
      const { fixture, sentFilters, urlFilters } = await restoreSizeFilters(
        { [SIZE_ATTRIBUTE_ID]: [heldId] },
        [
          { id: 'g1', value: '43 1/3' },
          { id: 'r1', value: '43,1/3' },
        ],
      );

      expect(sentFilters()).toEqual({ [SIZE_ATTRIBUTE_ID]: [heldId] });
      expect(sizePillLabels(fixture)).toEqual(['43 1/3']);
      expect(sizePill(fixture, '43 1/3').classList).toContain('active');

      sizePill(fixture, '43 1/3').click();

      expect(sentFilters()).toBeUndefined();
      expect(urlFilters()).toBeNull();
      expect(sizePill(fixture, '43 1/3').classList).not.toContain('active');
    });
  }

  it('switches off a size that the URL selects through an id that is no longer an option', async () => {
    // A link saved before sizes were grouped holds the id of one original value. The backend
    // still filters by it and marks the option of its group as selected.
    const { fixture, sentFilters, urlFilters } = await restoreSizeFilters(
      { [SIZE_ATTRIBUTE_ID]: ['legacy-value-id'] },
      [{ id: 'g1', value: '43 1/3', memberIds: ['legacy-value-id'] }],
    );

    expect(sentFilters()).toEqual({ [SIZE_ATTRIBUTE_ID]: ['legacy-value-id'] });
    expect(sizePill(fixture, '43 1/3').classList).toContain('active');

    sizePill(fixture, '43 1/3').click();

    expect(sentFilters()).toBeUndefined();
    expect(urlFilters()).toBeNull();
    expect(sizePill(fixture, '43 1/3').classList).not.toContain('active');

    // From here on the pill works with the id the facet sends.
    sizePill(fixture, '43 1/3').click();
    expect(sentFilters()).toEqual({ [SIZE_ATTRIBUTE_ID]: ['g1'] });
  });

  it('drops only the stale size id and keeps the other selected sizes and attributes', async () => {
    const { fixture, sentFilters } = await restoreSizeFilters(
      {
        [SIZE_ATTRIBUTE_ID]: ['legacy-value-id', 'size-value-44'],
        'color-attribute-id': ['black'],
      },
      [
        { id: 'g1', value: '43 1/3', memberIds: ['legacy-value-id'] },
        { id: 'size-value-44', value: '44' },
      ],
    );

    sizePill(fixture, '43 1/3').click();

    expect(sentFilters()).toEqual({
      [SIZE_ATTRIBUTE_ID]: ['size-value-44'],
      'color-attribute-id': ['black'],
    });
    expect(sizePill(fixture, '43 1/3').classList).not.toContain('active');
    expect(sizePill(fixture, '44').classList).toContain('active');
  });
});

describe('Products standalone category descendants', () => {
  it('resolves a clean parent/child URL to runtime category IDs', async () => {
    const productsApi = jasmine.createSpyObj<ProductsApiService>('ProductsApiService', ['search']);
    productsApi.search.and.returnValue(
      of({ variants: [], availableCategories: [], availableAttributes: [], totalResults: 0 }),
    );
    const catalogApi = jasmine.createSpyObj<CatalogApiService>('CatalogApiService', [
      'getCategoryIdByName',
      'getCategoryValues',
      'getCategoryChildren',
      'getAttributeIdByName',
      'getAttributeValues',
    ]);
    catalogApi.getAttributeIdByName.and.returnValue(of('pol-id'));
    catalogApi.getAttributeValues.and.callFake((id) => catalogApi.getCategoryValues(id));
    catalogApi.getCategoryIdByName.and.returnValue(of('category-id'));
    catalogApi.getCategoryValues.and.callFake((id) =>
      id === 'pol-id'
        ? of([{ id: 'men-id', value: 'MUSKARCI' }])
        : of([{ id: 'toys-id', value: 'IGRACKE_I_OSTALO', hasChildren: true }]),
    );
    catalogApi.getCategoryChildren.and.returnValue(
      of([{ id: 'rollers-id', value: 'ROLERI_ZA_DJECU' }]),
    );

    await TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideZonelessChangeDetection(),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(
              convertToParamMap({
                gender: 'igracke-i-ostalo',
                category: 'roleri-za-djecu',
              }),
            ),
            queryParamMap: of(convertToParamMap({})),
          },
        },
        { provide: ProductsApiService, useValue: productsApi },
        { provide: CatalogApiService, useValue: catalogApi },
        {
          provide: ViewportScroller,
          useValue: jasmine.createSpyObj<ViewportScroller>('ViewportScroller', [
            'scrollToPosition',
          ]),
        },
      ],
      imports: [Products],
    }).compileComponents();

    const fixture = TestBed.createComponent(Products);
    fixture.detectChanges();

    expect(catalogApi.getCategoryChildren).toHaveBeenCalledOnceWith('toys-id');
    expect(productsApi.search.calls.mostRecent().args[0]).toEqual(
      jasmine.objectContaining({
        initialCategoryFilters: {},
        categoryFilters: { 'category-id': ['rollers-id'] },
      }),
    );
  });
});

describe('Products gender-aware category context', () => {
  it('keeps POL and KATEGORIJA while deriving visible children and changing catalog state', async () => {
    const productsApi = jasmine.createSpyObj<ProductsApiService>('ProductsApiService', ['search']);
    productsApi.search.and.returnValue(
      of({
        variants: [],
        availableCategories: [
          {
            id: 'category-id',
            name: 'KATEGORIJA',
            values: [
              { id: 'shirts-id', value: 'Majice', count: 21, alreadySelected: false },
              { id: 'bras-id', value: 'Grudnjaci', count: 0, alreadySelected: false },
            ],
          },
          {
            id: 'brand-id',
            name: 'BREND',
            values: [{ id: 'brand-value-id', value: 'TEST', count: 4, alreadySelected: false }],
          },
        ],
        availableAttributes: [],
        totalResults: 48,
      }),
    );
    const catalogApi = jasmine.createSpyObj<CatalogApiService>('CatalogApiService', [
      'getCategoryIdByName',
      'getCategoryValues',
      'getCategoryChildren',
      'getAttributeIdByName',
      'getAttributeValues',
    ]);
    catalogApi.getAttributeIdByName.and.returnValue(of('gender-attribute-id'));
    catalogApi.getAttributeValues.and.callFake((id) => catalogApi.getCategoryValues(id));
    catalogApi.getCategoryIdByName.and.returnValue(of('category-id'));
    catalogApi.getCategoryValues.and.callFake((id) =>
      id === 'gender-attribute-id'
        ? of([{ id: 'men-id', value: 'MUSKARCI', displayValue: 'Muškarci' }])
        : of([
            {
              id: 'clothing-id',
              value: 'ODECA',
              displayValue: 'Odjeća',
              hasChildren: true,
            },
          ]),
    );
    catalogApi.getCategoryChildren.and.returnValue(
      of([
        { id: 'shirts-id', value: 'MAJICE', displayValue: 'Majice' },
        { id: 'bras-id', value: 'BRUSEVI', displayValue: 'Grudnjaci' },
        { id: 'dresses-id', value: 'HALJINE', displayValue: 'Haljine' },
      ]),
    );

    await TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideZonelessChangeDetection(),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap({ gender: 'muskarci', category: 'odeca' })),
            queryParamMap: of(convertToParamMap({})),
          },
        },
        { provide: ProductsApiService, useValue: productsApi },
        { provide: CatalogApiService, useValue: catalogApi },
        {
          provide: ViewportScroller,
          useValue: jasmine.createSpyObj<ViewportScroller>('ViewportScroller', [
            'scrollToPosition',
          ]),
        },
      ],
      imports: [Products],
    }).compileComponents();

    const fixture = TestBed.createComponent(Products);
    const component = fixture.componentInstance;
    fixture.detectChanges();

    expect(productsApi.search.calls.mostRecent().args[0]).toEqual(
      jasmine.objectContaining({
        initialAttributeFilters: { 'gender-attribute-id': ['men-id'] },
        categoryFilters: { 'category-id': ['clothing-id'] },
      }),
    );
    expect(component.visibleCategoryChildren()).toEqual([
      {
        id: 'shirts-id',
        label: 'Majice',
        count: 21,
        selected: false,
        link: '/catalog/muskarci/odeca/majice',
      },
    ]);
    fixture.detectChanges();
    const renderedText = String(fixture.nativeElement.textContent);
    expect(renderedText).toContain('Majice');
    expect(renderedText).not.toContain('Grudnjaci');
    expect(renderedText).not.toContain('Haljine');

    component.setSort('cijena_opadajuce');
    component.toggleBrand('brand-value-id');
    component.goPage(2);

    expect(productsApi.search.calls.mostRecent().args[0]).toEqual(
      jasmine.objectContaining({
        initialAttributeFilters: { 'gender-attribute-id': ['men-id'] },
        categoryFilters: {
          'category-id': ['clothing-id'],
          'brand-id': ['brand-value-id'],
        },
        page: 1,
        sortBy: 'PRICE',
        sortOrder: 'DESC',
      }),
    );
  });
});

describe('Products pinned category heading', () => {
  const CATEGORY = '11111111-1111-4111-8111-111111111111';
  let productsApi: jasmine.SpyObj<ProductsApiService>;
  let getCategoryValues: jasmine.Spy;

  const open = async (
    icf: Record<string, string[]>,
    lookup: (categoryId: string) => Observable<unknown[]>,
  ): Promise<ComponentFixture<Products>> => {
    productsApi = jasmine.createSpyObj<ProductsApiService>('ProductsApiService', ['search']);
    productsApi.search.and.returnValue(of({
      variants: [], availableCategories: [], availableAttributes: [], totalResults: 0,
    }));
    await TestBed.configureTestingModule({
      imports: [Products],
      providers: [
        provideRouter([]), provideHttpClient(), provideZonelessChangeDetection(),
        { provide: ProductsApiService, useValue: productsApi },
        { provide: ActivatedRoute, useValue: {
          paramMap: of(convertToParamMap({})),
          queryParamMap: of(convertToParamMap({ icf: JSON.stringify(icf) })),
        } },
        { provide: ViewportScroller, useValue: jasmine.createSpyObj('ViewportScroller', ['scrollToPosition']) },
      ],
    }).compileComponents();
    getCategoryValues = spyOn(TestBed.inject(CatalogApiService), 'getCategoryValues')
      .and.callFake(lookup as never);
    const fixture = TestBed.createComponent(Products);
    fixture.detectChanges();
    return fixture;
  };

  const headingText = (fixture: ComponentFixture<Products>): string => {
    fixture.detectChanges();
    return String((fixture.nativeElement as HTMLElement).querySelector('.sub')?.textContent).trim();
  };

  it('names the pinned value in the heading and still sends the icf map', async () => {
    const icf = { [CATEGORY]: ['v1'] };
    const fixture = await open(icf, () => of([{ id: 'v1', value: 'ADIDAS', displayValue: 'Adidas' }]));

    expect(headingText(fixture)).toBe('Adidas');
    expect(fixture.componentInstance.heading()).toBe('Adidas');
    expect(getCategoryValues).toHaveBeenCalledWith(CATEGORY);
    expect(productsApi.search.calls.mostRecent().args[0].initialCategoryFilters).toEqual(icf);
  });

  it('joins two values of one category', async () => {
    const fixture = await open({ [CATEGORY]: ['a', 'b'] }, () => of([
      { id: 'a', value: 'A', displayValue: 'A' },
      { id: 'b', value: 'B', displayValue: 'B' },
    ]));

    expect(fixture.componentInstance.heading()).toBe('A, B');
  });

  it('never looks up a key that is not an id', async () => {
    const fixture = await open({ 'x/../../orders/admin': ['v1'] }, () => of([]));

    expect(getCategoryValues).not.toHaveBeenCalled();
    expect(fixture.componentInstance.heading()).toBe('Svi proizvodi');
  });

  it('does not look anything up for more than three groups', async () => {
    const ids = [1, 2, 3, 4].map((n) => `${n}1111111-1111-4111-8111-111111111111`);
    const fixture = await open(
      Object.fromEntries(ids.map((id) => [id, ['v1']])),
      () => of([{ id: 'v1', value: 'X', displayValue: 'X' }]),
    );

    expect(getCategoryValues).not.toHaveBeenCalled();
    expect(fixture.componentInstance.heading()).toBe('Svi proizvodi');
  });

  it('still loads products with the default heading when the lookup fails', async () => {
    const icf = { [CATEGORY]: ['v1'] };
    const fixture = await open(icf, () => throwError(() => new Error('down')));

    expect(productsApi.search).toHaveBeenCalled();
    expect(productsApi.search.calls.mostRecent().args[0].initialCategoryFilters).toEqual(icf);
    expect(fixture.componentInstance.heading()).toBe('Svi proizvodi');
  });
});
