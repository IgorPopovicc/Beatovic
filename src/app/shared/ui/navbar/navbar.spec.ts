import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { ChangeDetectorRef, provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { Navbar } from './navbar';
import { CatalogApiService } from '../../../core/api/catalog-api.sevice';
import { CategoryVisibilityService } from '../../../core/api/category-visibility.service';
import { of, Subject, throwError } from 'rxjs';

describe('Navbar', () => {
  let component: Navbar;
  let fixture: ComponentFixture<Navbar>;
  let catalogApi: jasmine.SpyObj<CatalogApiService>;
  let categoryVisibility: jasmine.SpyObj<CategoryVisibilityService>;

  beforeEach(async () => {
    catalogApi = jasmine.createSpyObj<CatalogApiService>('CatalogApiService', [
      'getCategoryIdByName',
      'getCategoryValues',
      'getCategoryChildren',
      'getCategoryValuesByName',
      'getAttributeIdByName',
      'getAttributeValues',
    ]);
    // Gender is the POL variant attribute; categories only resolve KATEGORIJA.
    catalogApi.getAttributeIdByName.and.callFake((name) => of(name === 'POL' ? 'pol-id' : null));
    catalogApi.getAttributeValues.and.callFake((id) => catalogApi.getCategoryValues(id));
    catalogApi.getCategoryValuesByName.and.callFake((name) =>
      of({
        categoryId: name === 'SPORT' ? 'sport-runtime-id' : 'brand-runtime-id',
        values: name === 'SPORT'
          ? [{ id: 'football-runtime-id', value: ' fudbal ' }]
          : [{ id: 'colmar-runtime-id', value: 'colmar' }],
      }),
    );
    catalogApi.getCategoryIdByName.and.callFake((name) =>
      of(name === 'KATEGORIJA' ? 'category-id' : null),
    );
    catalogApi.getCategoryValues.and.callFake((id) =>
      id === 'pol-id'
        ? of([
            { id: 'kids-runtime-id', value: 'DECA', displayValue: 'Djeca' },
            { id: 'babies-runtime-id', value: 'BEBE', displayValue: 'Bebe' },
            { id: 'men-runtime-id', value: 'MUSKARCI', displayValue: 'Muškarci' },
            { id: 'women-runtime-id', value: 'ZENE', displayValue: 'Žene' },
          ])
        : of([
            {
              id: 'category-runtime-id',
              value: 'OBUCA',
              displayValue: 'OBUĆA',
              hasChildren: true,
            },
            {
              id: 'clothing-runtime-id',
              value: 'ODECA',
              displayValue: 'ODJEĆA',
              hasChildren: true,
            },
            {
              id: 'toys-runtime-id',
              value: 'IGRACKE_I_OSTALO',
              displayValue: 'Igračke',
              hasChildren: true,
            },
            {
              id: 'equipment-runtime-id',
              value: 'OPREMA',
              displayValue: 'Oprema',
              hasChildren: false,
            },
          ]),
    );
    categoryVisibility = jasmine.createSpyObj<CategoryVisibilityService>(
      'CategoryVisibilityService',
      ['getVisibleChildren'],
    );
    categoryVisibility.getVisibleChildren.and.returnValue(
      of([
        {
          id: 'child-runtime-id',
          value: 'PATIKE_ZA_TRČANJE',
          displayValue: 'Patike za trčanje',
          count: 4,
          alreadySelected: false,
        },
      ]),
    );

    await TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideZonelessChangeDetection(),
        {
          provide: CatalogApiService,
          useValue: catalogApi,
        },
        {
          provide: CategoryVisibilityService,
          useValue: categoryVisibility,
        },
      ],
      imports: [Navbar],
    }).compileComponents();

    fixture = TestBed.createComponent(Navbar);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('normalizes arbitrary backend order through stable category values', () => {
    expect(component.menu().map((item) => item.label)).toEqual([
      'Početna',
      'Muškarci',
      'Žene',
      'Djeca',
      'Bebe',
      'Fudbal',
      'Igračke',
      'Ostalo',
      'Colmar',
      'Brendovi',
    ]);
    expect(component.menuLoading()).toBeFalse();
  });

  it('uses runtime SPORT/FUDBAL and BREND/COLMAR IDs as initial filters on normal listing links', () => {
    expect(catalogApi.getCategoryValuesByName.calls.allArgs()).toEqual([['SPORT'], ['BREND']]);
    const entries = [
      ['Fudbal', { 'sport-runtime-id': ['football-runtime-id'] }],
      ['Colmar', { 'brand-runtime-id': ['colmar-runtime-id'] }],
    ] as const;
    for (const [label, filters] of entries) {
      const item = component.menu().find((entry) => entry.label === label)!;
      expect(item.link).toBe('/products');
      expect(JSON.parse(item.queryParams!['icf'])).toEqual(filters);
    }
    expect(component.menu().filter((item) => item.featured).map((item) => item.label))
      .toEqual(['Colmar']);
  });

  for (const group of ['SPORT', 'BREND']) {
    for (const failure of ['missing category', 'missing value', 'blank id', 'API failure']) {
      it(`keeps existing entries usable with ${group}: ${failure}`, () => {
        catalogApi.getCategoryValuesByName.and.callFake((name) => {
          if (name !== group) return of({ categoryId: 'other', values: [
            { id: 'other-value', value: name === 'SPORT' ? 'FUDBAL' : 'COLMAR' },
          ] });
          if (failure === 'API failure') return throwError(() => new Error('unavailable'));
          if (failure === 'missing category') return of(null);
          return of({ categoryId: 'group', values: failure === 'missing value'
            ? [{ id: 'wrong-value', value: 'OTHER' }]
            : [{ id: ' ', value: name === 'SPORT' ? 'FUDBAL' : 'COLMAR' }] });
        });
        (component as unknown as { loadDynamicMenu(): void }).loadDynamicMenu();
        expect(component.menuLoading()).toBeFalse();
        expect(component.menu().some((item) => item.label === (group === 'SPORT' ? 'Fudbal' : 'Colmar')))
          .toBeFalse();
        expect(component.menu().map((item) => item.label)).toContain('Igračke');
        expect(component.menu().map((item) => item.label)).toContain('Ostalo');
        expect(component.menu().map((item) => item.label)).toContain('Brendovi');
      });
    }
  }

  it('waits for asynchronous values without exposing an unfiltered link', async () => {
    fixture.destroy();
    const values = new Subject<{ categoryId: string; values: { id: string; value: string }[] }>();
    catalogApi.getCategoryValuesByName.and.returnValue(values);
    fixture = TestBed.createComponent(Navbar);
    component = fixture.componentInstance;
    fixture.detectChanges();
    expect(component.menuLoading()).toBeTrue();
    expect(component.menu().some((item) => item.link === '/products')).toBeFalse();
    (fixture.nativeElement.querySelector('.menu-btn') as HTMLElement).click();
    values.next({ categoryId: 'sport-late-id', values: [{ id: 'football-late-id', value: 'FUDBAL' }] });
    values.complete();
    await fixture.whenStable();
    expect(component.menuLoading()).toBeFalse();
    const link = fixture.nativeElement.querySelector('a[href^="/products"]') as HTMLAnchorElement;
    expect(JSON.parse(new URL(link.href).searchParams.get('icf')!))
      .toEqual({ 'sport-late-id': ['football-late-id'] });
  });

  it('skips a known no-image candidate when a later real search image exists', () => {
    const image = component.pickImageUrl({
      id: 'variant-id',
      productName: 'Proizvod',
      mainImageWebUrl: '/media/product/no-image-web.jpg',
      images: [{ id: 'image-id', webUrl: 'real-image.webp', displayed: true }],
    });

    expect(image).toContain('/media/product/real-image.webp');
    expect(image).not.toContain('no-image');
  });

  it('closes from the backdrop and releases the page scroll lock', async () => {
    (fixture.nativeElement.querySelector('.menu-btn') as HTMLElement).click();
    await fixture.whenStable();

    expect(component.mobileOpen).toBeTrue();
    expect(document.body.style.position).toBe('fixed');

    const backdrop = fixture.nativeElement.querySelector('.backdrop') as HTMLElement;
    backdrop.click();
    await fixture.whenStable();

    expect(component.mobileOpen).toBeFalse();
    expect(document.body.style.position).toBe('');
  });

  it('closes the drawer after a final navigation link is selected', async () => {
    (fixture.nativeElement.querySelector('.menu-btn') as HTMLElement).click();
    await fixture.whenStable();

    const homeLink = fixture.nativeElement.querySelector('.menu-col.main a.menu-item') as HTMLElement;
    homeLink.click();
    await fixture.whenStable();

    expect(component.mobileOpen).toBeFalse();
    expect(component.activeParent()).toBeNull();
  });

  it('uses stable category values in clean URLs and lazy-loads runtime child IDs', () => {
    const genderIndex = component.menu().findIndex((item) => item.label === 'Muškarci');
    component.openSub(genderIndex);
    const category = component.activeChildren()[0];

    expect(category.label).toBe('OBUĆA');
    expect(category.link).toBe('/catalog/muskarci/obuca');
    expect(category.link).not.toContain('runtime-id');

    component.toggleCategoryChildren(category);

    expect(categoryVisibility.getVisibleChildren).toHaveBeenCalledOnceWith({
      categoryId: 'category-id',
      parentCategoryValueId: 'category-runtime-id',
      genderAttributeId: 'pol-id',
      genderValueId: 'men-runtime-id',
    });
    expect(component.activeChildren()[0].descendants).toEqual([
      { label: 'Patike za trčanje', link: '/catalog/muskarci/obuca/patike-za-trčanje' },
    ]);
  });

  it('allows a lazy child request to be retried after a temporary failure', () => {
    const genderIndex = component.menu().findIndex((item) => item.label === 'Muškarci');
    component.openSub(genderIndex);
    categoryVisibility.getVisibleChildren.and.returnValues(
      throwError(() => new Error('temporary')),
      of([
        {
          id: 'child-id',
          value: 'PATIKE',
          displayValue: 'Patike',
          count: 2,
          alreadySelected: false,
        },
      ]),
    );

    component.toggleCategoryChildren(component.activeChildren()[0]);
    expect(component.activeChildren()[0].error).toBeTrue();
    expect(component.activeChildren()[0].descendants).toBeUndefined();

    component.toggleCategoryChildren(component.activeChildren()[0]);
    expect(categoryVisibility.getVisibleChildren).toHaveBeenCalledTimes(2);
    expect(component.activeChildren()[0].descendants).toEqual([
      { label: 'Patike', link: '/catalog/muskarci/obuca/patike' },
    ]);
  });

  it('exposes standalone category descendants through clean lazy-loaded URLs', () => {
    const toysIndex = component.menu().findIndex((item) => item.label === 'Igračke');
    component.openSub(toysIndex);
    const toysRoot = component.activeChildren()[0];

    expect(toysRoot.link).toBe('/catalog/igracke-i-ostalo');
    component.toggleCategoryChildren(toysRoot);

    expect(categoryVisibility.getVisibleChildren).toHaveBeenCalledOnceWith({
      categoryId: 'category-id',
      parentCategoryValueId: 'toys-runtime-id',
      genderAttributeId: undefined,
      genderValueId: undefined,
    });
    expect(component.activeChildren()[0].descendants).toEqual([
      {
        label: 'Patike za trčanje',
        link: '/catalog/igracke-i-ostalo/patike-za-trčanje',
      },
    ]);
  });

  it('keeps visibility isolated when the same raw parent is opened under different genders', () => {
    categoryVisibility.getVisibleChildren.and.callFake((request) =>
      request.genderValueId === 'men-runtime-id'
        ? of([
            {
              id: 'shirts-id',
              value: 'MAJICE',
              displayValue: 'Majice',
              count: 12,
              alreadySelected: false,
            },
          ])
        : of([
            {
              id: 'dresses-id',
              value: 'HALJINE',
              displayValue: 'Haljine',
              count: 8,
              alreadySelected: false,
            },
          ]),
    );

    const menIndex = component.menu().findIndex((item) => item.label === 'Muškarci');
    component.openSub(menIndex);
    const menClothing = component.activeChildren().find((child) => child.value === 'ODECA');
    expect(menClothing).toBeDefined();
    component.toggleCategoryChildren(menClothing!);

    const womenIndex = component.menu().findIndex((item) => item.label === 'Žene');
    component.openSub(womenIndex);
    const womenClothing = component.activeChildren().find((child) => child.value === 'ODECA');
    expect(womenClothing).toBeDefined();
    component.toggleCategoryChildren(womenClothing!);

    expect(
      component.activeChildren().find((child) => child.value === 'ODECA')?.descendants,
    ).toEqual([{ label: 'Haljine', link: '/catalog/zene/odeca/haljine' }]);

    component.openSub(menIndex);
    expect(
      component.activeChildren().find((child) => child.value === 'ODECA')?.descendants,
    ).toEqual([{ label: 'Majice', link: '/catalog/muskarci/odeca/majice' }]);
  });

  it('uses safe public links when the category API is unavailable', () => {
    catalogApi.getCategoryIdByName.and.returnValue(
      throwError(() => new Error('catalog unavailable')),
    );

    (component as unknown as { loadDynamicMenu(): void }).loadDynamicMenu();

    expect(component.menu()).toEqual([
      { label: 'Početna', link: '/' },
      { label: 'Brendovi', link: '/brands', dividerBefore: true },
    ]);
  });
  describe('raised header', () => {
    const header = () => fixture.nativeElement.querySelector('header.nav-wrap') as HTMLElement;
    // mobileOpen is a plain field: outside a UI event, mark the view dirty like a click would.
    const markDirty = () => fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck();

    it('adds nav-raised only while the drawer is open', () => {
      expect(header().classList).not.toContain('nav-raised');

      component.toggleMenu();
      markDirty();
      fixture.detectChanges();
      expect(header().classList).toContain('nav-raised');

      component.closeMenu();
      markDirty();
      fixture.detectChanges();
      expect(header().classList).not.toContain('nav-raised');
    });

    it('adds nav-raised only while the search is open', () => {
      component.toggleSearch();
      fixture.detectChanges();
      expect(component.searchOpen()).toBeTrue();
      expect(header().classList).toContain('nav-raised');

      component.toggleSearch();
      fixture.detectChanges();
      expect(component.searchOpen()).toBeFalse();
      expect(header().classList).not.toContain('nav-raised');
    });
  });

  describe('drawer focus and scroll containment', () => {
    const timer = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

    it('focuses the back button without scrolling when a submenu opens', async () => {
      const back = fixture.nativeElement.querySelector('.back-btn') as HTMLElement;
      const focus = spyOn(back, 'focus');
      const trigger = fixture.nativeElement.querySelector('.menu-item.has-children') as HTMLElement;

      trigger.click();
      await timer();

      expect(component.activeParent()).not.toBeNull();
      expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    });

    it('focuses the close button without scrolling when the drawer opens', async () => {
      const close = fixture.nativeElement.querySelector('.drawer-close') as HTMLElement;
      const focus = spyOn(close, 'focus');

      component.toggleMenu();
      await timer();

      expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    });

    it('puts the drawer panels back when they get scrolled', () => {
      const panels = fixture.nativeElement.querySelector('.drawer-panels') as HTMLElement;
      Object.defineProperty(panels, 'scrollLeft', { value: 81, writable: true, configurable: true });
      Object.defineProperty(panels, 'scrollTop', { value: 5, writable: true, configurable: true });

      panels.dispatchEvent(new Event('scroll'));

      expect(panels.scrollLeft).toBe(0);
      expect(panels.scrollTop).toBe(0);
    });

    it('leaves already aligned drawer panels at 0 without throwing', () => {
      const panels = fixture.nativeElement.querySelector('.drawer-panels') as HTMLElement;
      Object.defineProperty(panels, 'scrollLeft', { value: 0, writable: true, configurable: true });
      Object.defineProperty(panels, 'scrollTop', { value: 0, writable: true, configurable: true });

      expect(() => panels.dispatchEvent(new Event('scroll'))).not.toThrow();

      expect(panels.scrollLeft).toBe(0);
      expect(panels.scrollTop).toBe(0);
    });
  });

  describe('submenu reveal and failed load', () => {
    const twoChildren = () =>
      of([
        { id: 'a-id', value: 'A', displayValue: 'Aaa', count: 1, alreadySelected: false },
        { id: 'b-id', value: 'B', displayValue: 'Bbb', count: 1, alreadySelected: false },
        { id: 'c-id', value: 'C', displayValue: 'Ccc', count: 1, alreadySelected: false },
      ]);
    const rect = (top: number, bottom: number) =>
      ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;

    async function openDrawerSubmenu(): Promise<{
      list: HTMLElement;
      group: HTMLElement;
      button: HTMLButtonElement;
    }> {
      component.toggleMenu();
      component.openSub(component.menu().findIndex((item) => item.label === 'Muškarci'));
      fixture.detectChanges();
      await fixture.whenStable();
      const list = fixture.nativeElement.querySelector('.submenu-list') as HTMLElement;
      const button = list.querySelector('.submenu-expand') as HTMLButtonElement;
      const group = button.closest('li') as HTMLElement;
      return { list, group, button };
    }

    const settle = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
      await new Promise<void>((resolve) => setTimeout(resolve));
    };

    it('scrolls the list by hidden pixels plus 8 when the opened group is below the fold', async () => {
      categoryVisibility.getVisibleChildren.and.callFake(twoChildren);
      const { list, group, button } = await openDrawerSubmenu();
      spyOn(list, 'getBoundingClientRect').and.returnValue(rect(100, 300));
      spyOn(group, 'getBoundingClientRect').and.returnValue(rect(260, 420));
      const scrollBy = spyOn(list, 'scrollBy');

      button.click();
      await settle();

      expect(scrollBy).toHaveBeenCalledTimes(1);
      expect((scrollBy.calls.mostRecent().args[0] as ScrollToOptions).top).toBe(128);
    });

    it('does not scroll when the opened group already fits', async () => {
      categoryVisibility.getVisibleChildren.and.callFake(twoChildren);
      const { list, group, button } = await openDrawerSubmenu();
      spyOn(list, 'getBoundingClientRect').and.returnValue(rect(100, 300));
      spyOn(group, 'getBoundingClientRect').and.returnValue(rect(260, 280));
      const scrollBy = spyOn(list, 'scrollBy');

      button.click();
      await settle();

      expect(scrollBy).not.toHaveBeenCalled();
    });

    it('does not scroll when an expanded group is collapsed', async () => {
      categoryVisibility.getVisibleChildren.and.callFake(twoChildren);
      const { list, group, button } = await openDrawerSubmenu();
      button.click();
      await settle();
      expect(button.getAttribute('aria-expanded')).toBe('true');

      spyOn(list, 'getBoundingClientRect').and.returnValue(rect(100, 300));
      spyOn(group, 'getBoundingClientRect').and.returnValue(rect(260, 420));
      const scrollBy = spyOn(list, 'scrollBy');

      button.click();
      await settle();

      expect(button.getAttribute('aria-expanded')).toBe('false');
      expect(scrollBy).not.toHaveBeenCalled();
    });

    it('does not scroll when no trigger element is passed', async () => {
      categoryVisibility.getVisibleChildren.and.callFake(twoChildren);
      const { list } = await openDrawerSubmenu();
      const scrollBy = spyOn(list, 'scrollBy');

      component.toggleCategoryChildren(component.activeChildren()[0]);
      await settle();

      expect(scrollBy).not.toHaveBeenCalled();
    });

    it('shows a retry message after a failed load and replaces it on a successful retry', async () => {
      categoryVisibility.getVisibleChildren.and.returnValues(
        throwError(() => new Error('temporary')),
        twoChildren(),
      );
      const { list, button } = await openDrawerSubmenu();

      button.click();
      await settle();

      const message = list.querySelector('.submenu-empty') as HTMLElement;
      expect(message.textContent!.trim()).toBe('Potkategorije se nisu učitale. Pokušajte ponovo.');
      expect(message.getAttribute('role')).toBe('status');
      expect(list.querySelector('.submenu-nested')).toBeNull();

      button.click();
      await settle();

      expect(list.querySelector('.submenu-empty')).toBeNull();
      const links = Array.from(list.querySelectorAll('.submenu-nested a')).map((a) =>
        a.textContent!.trim(),
      );
      expect(links).toEqual(['Aaa', 'Bbb', 'Ccc']);
    });
  });
});
