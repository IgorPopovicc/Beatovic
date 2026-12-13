import { CommonModule, ViewportScroller } from '@angular/common';
import {
  afterRenderEffect,
  Component,
  computed,
  inject,
  OnDestroy,
  OnInit,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  ActivatedRoute,
  NavigationEnd,
  NavigationStart,
  ParamMap,
  Params,
  Router,
  RouterLink,
  Scroll,
} from '@angular/router';
import { EMPTY, Observable, Subscription, combineLatest, forkJoin, of } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';

import { ProductsApiService } from '../../core/api/products-api.service';
import {
  ApiCategoryValue,
  ProductsSearchRequest,
  ProductSearchResponse,
  Variant,
} from '../../core/api/catalog.models';
import { ProductCardComponent, ProductCard } from '../../shared/ui/product-card/product-card';
import { mapVariantToProductCard } from '../../shared/ui/product-card/product-card.mapper';
import { CatalogApiService } from '../../core/api/catalog-api.sevice';
import { fromSlug, toLabel, toSlug } from '../../core/api/catalog-slug';
import { SeoService } from '../../core/seo/seo.service';
import { colorSwatchLabel, parseColorSwatch } from '../../shared/utils/color-swatch';
import { compareSizeLabels, formatSizeLabel } from '../../shared/utils/size-label';
import { CategoryVisibilityService } from '../../core/api/category-visibility.service';

type SortKey = 'preporucujemo' | 'naziv_az' | 'naziv_za' | 'cijena_rastuce' | 'cijena_opadajuce';
type SortBy = 'PRIORITY' | 'NAME' | 'PRICE';
type SortOrder = 'ASC' | 'DESC';

type FilterOption = {
  id: string;
  label: string;
  count: number;
  selected: boolean;
};

type ColorFilterOption = FilterOption & { background: string };

// One size pill can stand for several API options that share a standard label.
type SizeFilterOption = FilterOption & { ids: string[] };

type CategoryNavigationOption = FilterOption & { link: string };

type RouteContext = {
  genderSlug: string;
  categorySlug: string;
  subcategorySlug: string;
  searchQuery: string;
  searchMode: boolean;
  forceSale: boolean;
  initialCategoryFilters: Record<string, string[]>;
  // Gender (POL) is a variant attribute; fixed gender pages pin it here.
  initialAttributeFilters: Record<string, string[]>;
  categoryFilters: Record<string, string[]>;
  categoryCategoryId: string | null;
  parentCategoryValue: ApiCategoryValue | null;
  rawCategoryChildren: ApiCategoryValue[];
  categoryChildLinkPrefix: string;
  // API display names (with diacritics) for the heading and title; slugs are the fallback.
  // `pinned` names the category value a brand or sport link fixed on the all-products page.
  labels?: { gender?: string; category?: string; subcategory?: string; pinned?: string };
};

type RouteResolution =
  | {
      ok: true;
      context: RouteContext;
    }
  | {
      ok: false;
      reason: 'catalog_unavailable' | 'category_not_found';
      message: string;
      genderSlug: string;
      categorySlug: string;
    };

type ProductsRequestState = {
  searchQuery: string;
  initialCategoryFilters: Record<string, string[]>;
  initialAttributeFilters: Record<string, string[]>;
  categoryFilters: Record<string, string[]>;
  attributeFilters: Record<string, string[]>;
  minPrice: number | null;
  maxPrice: number | null;
  hasActiveDiscount: boolean | null;
  hasActiveStock: boolean | null;
  page: number; // backend is 0-based
  pageSize: number;
  sortBy: SortBy;
  sortOrder: SortOrder;
};

const DEFAULT_PAGE_SIZE = 24;
const MAX_VISIBLE_PAGES = 5;

export function visiblePageRange(
  currentPage: number,
  totalPages: number,
  maxVisible = MAX_VISIBLE_PAGES,
): number[] {
  const safeTotal = Math.max(0, Math.floor(totalPages));
  const visibleCount = Math.min(Math.max(1, Math.floor(maxVisible)), safeTotal);
  if (visibleCount === 0) return [];

  const safeCurrent = Math.max(1, Math.min(Math.floor(currentPage), safeTotal));
  const pagesBefore = Math.floor(visibleCount / 2);
  const latestStart = safeTotal - visibleCount + 1;
  const start = Math.max(1, Math.min(safeCurrent - pagesBefore, latestStart));

  return Array.from({ length: visibleCount }, (_, index) => start + index);
}

/** Shape of a category id. Anything else in a filter taken from the URL is not looked up. */
const CATEGORY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Component({
  selector: 'app-products',
  standalone: true,
  imports: [CommonModule, RouterLink, ProductCardComponent],
  templateUrl: './products.html',
  styleUrl: './products.scss',
})
export class Products implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly catalogApi = inject(CatalogApiService);
  private readonly categoryVisibility = inject(CategoryVisibilityService);
  private readonly productsApi = inject(ProductsApiService);
  private readonly seo = inject(SeoService);
  private readonly viewportScroller = inject(ViewportScroller);

  private routeSub?: Subscription;
  private searchSub?: Subscription;
  private scrollAfterPageLoad = false;
  private currentQueryParams: ParamMap | null = null;
  private readonly pendingInternalQueryStates = new Set<string>();
  // False while a new route context is being resolved, so a stale title is never re-applied.
  private seoContextReady = false;
  private readonly restorePosition = signal<[number, number] | null>(null);

  filtersOpen = signal(false);
  loading = signal(true);
  error = signal<string | null>(null);

  response = signal<ProductSearchResponse | null>(null);
  private currentContext = signal<RouteContext | null>(null);
  private requestState = signal<ProductsRequestState | null>(null);

  private readonly genderSlug = signal('');
  private readonly categorySlug = signal('');
  private readonly subcategorySlug = signal('');

  searchTerm = computed(() => this.requestState()?.searchQuery?.trim() ?? '');
  isSearchMode = computed(() => this.searchTerm().length > 0);
  isAllProductsMode = computed(() => {
    if (this.isSearchMode()) return false;
    return !this.genderSlug() && !this.categorySlug() && !this.subcategorySlug();
  });

  heading = computed(() => {
    if (this.isSearchMode()) {
      return `Rezultati pretrage za "${this.searchTerm()}"`;
    }

    if (this.isAllProductsMode()) {
      return this.currentContext()?.labels?.pinned || 'Svi proizvodi';
    }

    const labels = this.currentContext()?.labels;
    if (labels) {
      return [labels.gender, labels.category, labels.subcategory].filter(Boolean).join(' / ');
    }

    const gender = this.genderSlug();
    const category = this.categorySlug();
    const subcategory = this.subcategorySlug();
    const g = gender ? toLabel(fromSlug(gender)) : '';
    const c = category ? toLabel(fromSlug(category)) : '';
    const s = subcategory ? toLabel(fromSlug(subcategory)) : '';
    return [g, c, s].filter(Boolean).join(' / ');
  });

  sectionLabel = computed(() => {
    if (this.isSearchMode() || this.isAllProductsMode()) return 'Sve kategorije';
    return this.heading();
  });

  private readonly brandCategoryGroup = computed(() => {
    const categories = this.response()?.availableCategories ?? [];
    return categories.find((c) => this.normalizeKey(c.name) === 'BREND') ?? null;
  });

  private readonly sizeAttributeGroup = computed(() => {
    const attributes = this.response()?.availableAttributes ?? [];
    return attributes.find((a) => this.normalizeKey(a.name) === 'VELICINA') ?? null;
  });

  private readonly colorAttributeGroup = computed(() => {
    const attributes = this.response()?.availableAttributes ?? [];
    return attributes.find((a) => this.normalizeKey(a.name) === 'BOJA') ?? null;
  });

  availableBrands = computed<FilterOption[]>(() => {
    const group = this.brandCategoryGroup();
    if (!group?.values?.length) return [];

    const selected = this.selectedCategoryValueIds(group.id);
    return group.values
      .map((v) => ({
        id: v.id,
        label: String(v.displayValue ?? v.value ?? '').trim(),
        count: Number(v.count ?? 0),
        selected: v.alreadySelected ?? selected.has(v.id),
      }))
      .filter((v) => !!v.label)
      .sort((a, b) => a.label.localeCompare(b.label));
  });

  visibleCategoryChildren = computed<CategoryNavigationOption[]>(() => {
    const context = this.currentContext();
    const response = this.response();
    if (
      !context?.categoryCategoryId ||
      !context.parentCategoryValue ||
      !context.rawCategoryChildren.length ||
      !context.categoryChildLinkPrefix ||
      !response
    ) {
      return [];
    }

    const selectedIds = this.selectedCategoryValueIds(context.categoryCategoryId);
    return this.categoryVisibility
      .deriveVisibleChildren(
        context.categoryCategoryId,
        context.rawCategoryChildren,
        response.availableCategories ?? [],
      )
      .flatMap((child) => {
        const slug = toSlug(child.value);
        const label = String(child.displayValue ?? '').trim() || toLabel(child.value);
        if (!slug || !label) return [];

        return [
          {
            id: child.id,
            label,
            count: child.count,
            selected: selectedIds.has(child.id),
            link: `${context.categoryChildLinkPrefix}/${slug}`,
          },
        ];
      });
  });

  showCategoryNavigation = computed(() => {
    const context = this.currentContext();
    return !!context?.parentCategoryValue && context.rawCategoryChildren.length > 0;
  });

  availableSizes = computed<SizeFilterOption[]>(() => {
    const group = this.sizeAttributeGroup();
    if (!group?.values?.length) return [];

    const selected = this.selectedAttributeValueIds(group.id);
    // The API sends one option per size group. A spelling it has not grouped (43,1/3 or
    // 44.6666666666667) arrives as its own option: it gets the standard label here and joins the
    // pill that already carries that label.
    const byLabel = new Map<string, SizeFilterOption>();
    for (const v of group.values) {
      const label = formatSizeLabel(v.displayValue ?? v.value);
      if (!label) continue;

      const isSelected = v.alreadySelected ?? selected.has(v.id);
      const count = Number(v.count ?? 0);
      const existing = byLabel.get(label);
      if (existing) {
        existing.ids.push(v.id);
        existing.selected = existing.selected || isSelected;
        // A count is the number of distinct variants and two options can share variants.
        existing.count = Math.max(existing.count, count);
      } else {
        byLabel.set(label, { id: v.id, ids: [v.id], label, count, selected: isSelected });
      }
    }

    return [...byLabel.values()].sort((a, b) => compareSizeLabels(a.label, b.label));
  });

  availableColors = computed<ColorFilterOption[]>(() => {
    const group = this.colorAttributeGroup();
    if (!group?.values?.length) return [];

    const selected = this.selectedAttributeValueIds(group.id);
    return group.values
      .map((v) => {
        const raw = String(v.displayValue ?? v.value ?? '').trim();
        const swatch = parseColorSwatch(raw);
        if (!swatch) return null;
        return {
          id: v.id,
          label: colorSwatchLabel(raw),
          background: swatch.background,
          count: Number(v.count ?? 0),
          selected: v.alreadySelected ?? selected.has(v.id),
        } satisfies ColorFilterOption;
      })
      .filter((value): value is ColorFilterOption => value !== null);
  });

  priceBounds = computed(() => {
    const range = this.response()?.priceRange;
    return {
      min: Number(range?.minPrice ?? 0),
      max: Number(range?.maxPrice ?? 0),
    };
  });

  onlyInStock = computed(() => this.requestState()?.hasActiveStock === true);
  onlySale = computed(() => this.requestState()?.hasActiveDiscount === true);
  minPrice = computed(() => this.requestState()?.minPrice ?? null);
  maxPrice = computed(() => this.requestState()?.maxPrice ?? null);

  sortKey = computed<SortKey>(() => {
    const state = this.requestState();
    if (!state) return 'preporucujemo';
    return this.backendSortToUi(state.sortBy, state.sortOrder);
  });

  page = computed(() => (this.requestState()?.page ?? 0) + 1);
  pageSize = computed(() => this.requestState()?.pageSize ?? DEFAULT_PAGE_SIZE);

  allProducts = computed<ProductCard[]>(() => {
    const variants = this.response()?.variants ?? [];
    return variants.map((v) => this.mapVariantToProductCard(v));
  });

  // Backend already handles pagination/filtering. We render returned page as-is.
  pagedProducts = computed(() => this.allProducts());

  totalCount = computed(() => Number(this.response()?.totalResults ?? 0));

  totalPages = computed(() => {
    const size = Math.max(1, this.pageSize());
    const total = this.totalCount();
    return Math.max(1, Math.ceil(total / size));
  });

  visiblePages = computed(() => visiblePageRange(this.page(), this.totalPages()));

  constructor() {
    this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event instanceof NavigationStart) {
        this.restorePosition.set(null);
        if (event.navigationTrigger === 'popstate') this.scrollAfterPageLoad = false;
      } else if (event instanceof Scroll) {
        this.restorePosition.set(event.position);
      } else if (event instanceof NavigationEnd) {
        // RouteSeoService resets title/description from static route data on every navigation,
        // including this page's own filter/sort/page URL updates.
        this.reapplySeo();
      }
    });

    // Router scroll restoration can run while the asynchronous listing is still short.
    // Reapply its own saved position once the products have actually rendered.
    afterRenderEffect(() => {
      const position = this.restorePosition();
      if (position && !this.loading()) {
        this.viewportScroller.scrollToPosition(position);
        this.restorePosition.set(null);
      }
    });
  }

  ngOnInit(): void {
    this.routeSub = combineLatest([this.route.paramMap, this.route.queryParamMap])
      .pipe(
        switchMap(([params, queryParams]) => {
          this.currentQueryParams = queryParams;
          const queryStateKey = this.queryStateKeyFromParamMap(queryParams);
          if (this.pendingInternalQueryStates.delete(queryStateKey)) {
            return EMPTY;
          }

          // Cancel the previous route's product request before resolving the new runtime IDs.
          // This prevents a slower response from repainting stale gender/category facets.
          this.searchSub?.unsubscribe();
          this.searchSub = undefined;
          this.seoContextReady = false;
          this.currentContext.set(null);
          this.response.set(null);
          this.loading.set(true);
          this.error.set(null);

          const genderSlug = params.get('gender') ?? '';
          const sectionSlug = params.get('section') ?? '';
          const categorySlug = params.get('category') ?? sectionSlug;
          const subcategorySlug = params.get('subcategory') ?? '';
          const searchQuery = (queryParams.get('search') ?? queryParams.get('q') ?? '').trim();
          const forceSale = this.queryParamToBool(queryParams.get('sale'));

          this.genderSlug.set(genderSlug);
          this.categorySlug.set(categorySlug);
          this.subcategorySlug.set(subcategorySlug);

          if (searchQuery) {
            return of<RouteResolution>({
              ok: true,
              context: {
                genderSlug,
                categorySlug,
                subcategorySlug,
                searchQuery,
                searchMode: true,
                forceSale,
                initialCategoryFilters: {},
                initialAttributeFilters: {},
                categoryFilters: {},
                categoryCategoryId: null,
                parentCategoryValue: null,
                rawCategoryChildren: [],
                categoryChildLinkPrefix: '',
              },
            });
          }

          if (!genderSlug && !categorySlug && !subcategorySlug) {
            // A brand or sport link pins its category value through `icf`. The heading names it,
            // so that the page says what it lists instead of "Svi proizvodi".
            return this.pinnedCategoryLabel(queryParams.get('icf')).pipe(
              map(
                (pinned): RouteResolution => ({
                  ok: true,
                  context: {
                    genderSlug,
                    categorySlug,
                    subcategorySlug,
                    searchQuery: '',
                    searchMode: false,
                    forceSale,
                    initialCategoryFilters: {},
                    initialAttributeFilters: {},
                    categoryFilters: {},
                    categoryCategoryId: null,
                    parentCategoryValue: null,
                    rawCategoryChildren: [],
                    categoryChildLinkPrefix: '',
                    ...(pinned ? { labels: { pinned } } : {}),
                  },
                }),
              ),
            );
          }

          if (sectionSlug) {
            return this.catalogApi.getCategoryIdByName('KATEGORIJA').pipe(
              switchMap((katId) => {
                if (!katId) {
                  return of<RouteResolution>({
                    ok: false,
                    reason: 'catalog_unavailable',
                    message: 'Katalog trenutno nije dostupan.',
                    genderSlug,
                    categorySlug,
                  });
                }

                return this.catalogApi.getCategoryValues(katId, { onlyRoot: true }).pipe(
                  switchMap((values) => {
                    const category = values.find(
                      (value) =>
                        this.normalizeKey(value.value) === this.normalizeKey(fromSlug(sectionSlug)),
                    );
                    if (!category) {
                      return of({
                        ok: false,
                        reason: 'category_not_found',
                        message: 'Tražena kategorija nije pronađena.',
                        genderSlug,
                        categorySlug,
                      } satisfies RouteResolution);
                    }

                    return this.catalogApi.getCategoryChildren(category.id).pipe(
                      map(
                        (children) =>
                          ({
                            ok: true,
                            context: {
                              genderSlug: '',
                              categorySlug: sectionSlug,
                              subcategorySlug: '',
                              searchQuery: '',
                              searchMode: false,
                              forceSale,
                              initialCategoryFilters: {},
                              initialAttributeFilters: {},
                              categoryFilters: { [katId]: [category.id] },
                              categoryCategoryId: katId,
                              parentCategoryValue: category,
                              rawCategoryChildren: children,
                              categoryChildLinkPrefix: `/catalog/${sectionSlug}`,
                              labels: { category: this.displayLabel(category, sectionSlug) },
                            },
                          }) satisfies RouteResolution,
                      ),
                    );
                  }),
                );
              }),
              catchError(() =>
                of<RouteResolution>({
                  ok: false,
                  reason: 'catalog_unavailable',
                  message: 'Katalog trenutno nije dostupan.',
                  genderSlug,
                  categorySlug,
                }),
              ),
            );
          }

          return forkJoin([
            this.catalogApi.getAttributeIdByName('POL'),
            this.catalogApi.getCategoryIdByName('KATEGORIJA'),
          ]).pipe(
            switchMap(([polId, katId]) => {
              if (!polId || !katId) {
                return of<RouteResolution>({
                  ok: false,
                  reason: 'catalog_unavailable',
                  message: 'Katalog trenutno nije dostupan.',
                  genderSlug,
                  categorySlug,
                });
              }

              return combineLatest([
                this.catalogApi.getAttributeValues(polId),
                this.catalogApi.getCategoryValues(katId, { onlyRoot: true }),
              ]).pipe(
                switchMap(([polValues, katValues]) => {
                  const genderApiValue = fromSlug(genderSlug);
                  const categoryApiValue = fromSlug(categorySlug);

                  const genderValue = polValues.find(
                    (v) => this.normalizeKey(v.value) === this.normalizeKey(genderApiValue),
                  );
                  const categoryValue = katValues.find(
                    (v) => this.normalizeKey(v.value) === this.normalizeKey(categoryApiValue),
                  );

                  const standaloneParent =
                    !subcategorySlug && !genderValue
                      ? katValues.find(
                          (v) => this.normalizeKey(v.value) === this.normalizeKey(genderApiValue),
                        )
                      : null;

                  if (standaloneParent) {
                    return this.catalogApi.getCategoryChildren(standaloneParent.id).pipe(
                      map((children) => {
                        const child = children.find(
                          (value) =>
                            this.normalizeKey(value.value) === this.normalizeKey(categoryApiValue),
                        );
                        return child
                          ? ({
                              ok: true,
                              context: {
                                genderSlug: '',
                                categorySlug: genderSlug,
                                subcategorySlug: categorySlug,
                                searchQuery,
                                searchMode: false,
                                forceSale,
                                initialCategoryFilters: {},
                                initialAttributeFilters: {},
                                categoryFilters: { [katId]: [child.id] },
                                categoryCategoryId: katId,
                                parentCategoryValue: standaloneParent,
                                rawCategoryChildren: children,
                                categoryChildLinkPrefix: `/catalog/${genderSlug}`,
                                labels: {
                                  category: this.displayLabel(standaloneParent, genderSlug),
                                  subcategory: this.displayLabel(child, categorySlug),
                                },
                              },
                            } satisfies RouteResolution)
                          : ({
                              ok: false,
                              reason: 'category_not_found',
                              message: 'Tražena potkategorija nije pronađena.',
                              genderSlug,
                              categorySlug,
                            } satisfies RouteResolution);
                      }),
                    );
                  }

                  if (!genderValue || !categoryValue) {
                    return of({
                      ok: false,
                      reason: 'category_not_found',
                      message: 'Tražena kategorija nije pronađena.',
                      genderSlug,
                      categorySlug,
                    } satisfies RouteResolution);
                  }

                  const buildContext = (
                    categoryValueId: string,
                    children: ApiCategoryValue[],
                    subcategoryValue: ApiCategoryValue | null = null,
                  ): RouteResolution => ({
                    ok: true,
                    context: {
                      genderSlug,
                      categorySlug,
                      subcategorySlug,
                      searchQuery,
                      searchMode: false,
                      forceSale,
                      initialCategoryFilters: {},
                      initialAttributeFilters: { [polId]: [genderValue.id] },
                      categoryFilters: { [katId]: [categoryValueId] },
                      categoryCategoryId: katId,
                      parentCategoryValue: categoryValue,
                      rawCategoryChildren: children,
                      categoryChildLinkPrefix: `/catalog/${genderSlug}/${categorySlug}`,
                      labels: {
                        gender: this.displayLabel(genderValue, genderSlug),
                        category: this.displayLabel(categoryValue, categorySlug),
                        subcategory: subcategoryValue
                          ? this.displayLabel(subcategoryValue, subcategorySlug)
                          : '',
                      },
                    },
                  });

                  return this.catalogApi.getCategoryChildren(categoryValue.id).pipe(
                    map((children) => {
                      if (!subcategorySlug) return buildContext(categoryValue.id, children);

                      const child = children.find(
                        (value) =>
                          this.normalizeKey(value.value) ===
                          this.normalizeKey(fromSlug(subcategorySlug)),
                      );
                      return child
                        ? buildContext(child.id, children, child)
                        : ({
                            ok: false,
                            reason: 'category_not_found',
                            message: 'Tražena potkategorija nije pronađena.',
                            genderSlug,
                            categorySlug,
                          } satisfies RouteResolution);
                    }),
                  );
                }),
              );
            }),
            catchError(() =>
              of<RouteResolution>({
                ok: false,
                reason: 'catalog_unavailable',
                message: 'Katalog trenutno nije dostupan.',
                genderSlug,
                categorySlug,
              }),
            ),
          );
        }),
      )
      .subscribe((resolution) => {
        if (!resolution.ok) {
          this.handleRouteError(resolution);
          return;
        }

        this.error.set(null);
        this.response.set(null);
        this.currentContext.set(resolution.context);
        this.requestState.set(
          this.createRequestStateFromQuery(resolution.context, this.currentQueryParams),
        );
        this.seoContextReady = true;
        this.reapplySeo();
        this.runSearch();
      });
  }

  ngOnDestroy(): void {
    this.routeSub?.unsubscribe();
    this.searchSub?.unsubscribe();
  }

  openFilters(): void {
    this.filtersOpen.set(true);
  }

  closeFilters(): void {
    this.filtersOpen.set(false);
  }

  setSort(key: string): void {
    const sortKey = key as SortKey;
    const sort = this.uiSortToBackend(sortKey);
    this.patchRequestState((prev) => ({ ...prev, ...sort, page: 0 }));
  }

  setInStock(v: boolean): void {
    this.patchRequestState((prev) => ({
      ...prev,
      hasActiveStock: v ? true : null,
      page: 0,
    }));
  }

  setSale(v: boolean): void {
    this.patchRequestState((prev) => ({
      ...prev,
      hasActiveDiscount: v ? true : null,
      page: 0,
    }));
  }

  toggleBrand(valueId: string): void {
    const group = this.brandCategoryGroup();
    if (!group?.id) return;

    this.patchRequestState((prev) => {
      const current = new Set(prev.categoryFilters[group.id] ?? []);
      current.has(valueId) ? current.delete(valueId) : current.add(valueId);

      const categoryFilters = { ...prev.categoryFilters };
      if (current.size > 0) {
        categoryFilters[group.id] = Array.from(current);
      } else {
        delete categoryFilters[group.id];
      }

      return { ...prev, categoryFilters, page: 0 };
    });
  }

  toggleSize(option: SizeFilterOption): void {
    const group = this.sizeAttributeGroup();
    if (!group?.id) return;

    this.patchRequestState((prev) => {
      const current = new Set(prev.attributeFilters[group.id] ?? []);
      // Every id behind the pill is switched together, so the pill is either fully on or off.
      const held = option.ids.filter((id) => current.has(id));
      if (!option.selected && held.length === 0) {
        option.ids.forEach((id) => current.add(id));
      } else if (held.length > 0) {
        held.forEach((id) => current.delete(id));
      } else {
        // The API marked the pill as selected through an id that is not an option any more: a
        // link saved before sizes were grouped carries the id of a single spelling. Drop such ids.
        const optionIds = new Set(this.availableSizes().flatMap((size) => size.ids));
        for (const id of current) {
          if (!optionIds.has(id)) current.delete(id);
        }
      }

      const attributeFilters = { ...prev.attributeFilters };
      if (current.size > 0) {
        attributeFilters[group.id] = Array.from(current);
      } else {
        delete attributeFilters[group.id];
      }

      return { ...prev, attributeFilters, page: 0 };
    });
  }

  toggleColor(valueId: string): void {
    const group = this.colorAttributeGroup();
    if (!group?.id) return;

    this.patchRequestState((prev) => {
      const current = new Set(prev.attributeFilters[group.id] ?? []);
      current.has(valueId) ? current.delete(valueId) : current.add(valueId);

      const attributeFilters = { ...prev.attributeFilters };
      if (current.size > 0) {
        attributeFilters[group.id] = Array.from(current);
      } else {
        delete attributeFilters[group.id];
      }

      return { ...prev, attributeFilters, page: 0 };
    });
  }

  applyPrice(minRaw: string, maxRaw: string): void {
    const min = minRaw?.trim() ? Number(minRaw) : null;
    const max = maxRaw?.trim() ? Number(maxRaw) : null;

    const parsedMin = min !== null && !Number.isNaN(min) ? min : null;
    const parsedMax = max !== null && !Number.isNaN(max) ? max : null;

    if (parsedMin !== null && parsedMax !== null && parsedMin > parsedMax) {
      this.error.set('Minimalna cijena ne može biti veća od maksimalne.');
      return;
    }

    this.patchRequestState((prev) => ({
      ...prev,
      minPrice: parsedMin,
      maxPrice: parsedMax,
      page: 0,
    }));
  }

  clearPrice(): void {
    this.patchRequestState((prev) => ({
      ...prev,
      minPrice: null,
      maxPrice: null,
      page: 0,
    }));
  }

  resetFilters(keepSidebarState: boolean): void {
    const context = this.currentContext();
    const state = this.requestState();
    if (!context || !state) return;

    const next = {
      ...this.createDefaultRequestState(context),
      initialCategoryFilters: state.initialCategoryFilters,
      pageSize: state.pageSize,
      sortBy: state.sortBy,
      sortOrder: state.sortOrder,
    };

    if (!keepSidebarState) this.closeFilters();
    this.commitRequestState(state, next);
  }

  goPage(p: number): void {
    const max = this.totalPages();
    const clamped = Math.max(1, Math.min(p, max));
    if (clamped === this.page()) return;
    this.scrollAfterPageLoad = true;
    this.patchRequestState((prev) => ({ ...prev, page: clamped - 1 }));
  }

  retryLoad(): void {
    this.runSearch();
  }

  private patchRequestState(mutator: (prev: ProductsRequestState) => ProductsRequestState): void {
    const prev = this.requestState();
    if (!prev) return;
    const next = mutator(prev);
    this.commitRequestState(prev, next);
  }

  private commitRequestState(
    previous: ProductsRequestState,
    next: ProductsRequestState,
  ): void {
    if (this.requestStateKey(previous) === this.requestStateKey(next)) return;

    this.requestState.set(next);
    this.runSearch();
    this.syncRequestStateToUrl(next);
  }

  private runSearch(): void {
    const state = this.requestState();
    if (!state) return;

    this.loading.set(true);
    this.error.set(null);

    const body = this.buildRequestBody(state);
    this.searchSub?.unsubscribe();

    this.searchSub = this.productsApi.search(body).subscribe({
      next: (res) => {
        this.response.set(res ?? null);
        this.loading.set(false);

        if (this.totalCount() > 0 && this.page() > this.totalPages()) {
          this.goPage(this.totalPages());
          return;
        }

        this.applyCollectionStructuredData();
        if (this.scrollAfterPageLoad) {
          this.scrollAfterPageLoad = false;
          this.viewportScroller.scrollToPosition([0, 0]);
        }
      },
      error: (e) => {
        console.error(e);
        this.response.set(null);
        this.loading.set(false);
        this.scrollAfterPageLoad = false;
        this.error.set('Trenutno ne možemo učitati katalog. Molimo pokušajte ponovo.');
      },
    });
  }

  private buildRequestBody(state: ProductsRequestState): ProductsSearchRequest {
    const body: ProductsSearchRequest = {
      initialCategoryFilters: state.initialCategoryFilters,
      ...(Object.keys(state.initialAttributeFilters).length > 0
        ? { initialAttributeFilters: state.initialAttributeFilters }
        : {}),
      page: state.page,
      pageSize: state.pageSize,
      sortBy: state.sortBy,
      sortOrder: state.sortOrder,
    };

    if (state.searchQuery) body.searchQuery = state.searchQuery;
    if (Object.keys(state.categoryFilters).length > 0) body.categoryFilters = state.categoryFilters;
    if (Object.keys(state.attributeFilters).length > 0) {
      body.attributeFilters = state.attributeFilters;
    }
    if (state.minPrice !== null) body.minPrice = state.minPrice;
    if (state.maxPrice !== null) body.maxPrice = state.maxPrice;
    if (state.hasActiveDiscount !== null) body.hasActiveDiscount = state.hasActiveDiscount;
    if (state.hasActiveStock !== null) body.hasActiveStock = state.hasActiveStock;

    return body;
  }

  private createDefaultRequestState(context: RouteContext): ProductsRequestState {
    return {
      searchQuery: context.searchQuery,
      initialCategoryFilters: context.initialCategoryFilters,
      initialAttributeFilters: context.initialAttributeFilters,
      categoryFilters: context.categoryFilters,
      attributeFilters: {},
      minPrice: null,
      maxPrice: null,
      hasActiveDiscount: context.forceSale ? true : null,
      hasActiveStock: null,
      page: 0,
      pageSize: DEFAULT_PAGE_SIZE,
      sortBy: 'PRIORITY',
      sortOrder: 'DESC',
    };
  }

  private createRequestStateFromQuery(
    context: RouteContext,
    queryParams: ParamMap | null,
  ): ProductsRequestState {
    const defaults = this.createDefaultRequestState(context);
    if (!queryParams) return defaults;

    const requestedPage = this.positiveInteger(queryParams.get('page')) ?? 1;
    const requestedSort = this.validSortKey(queryParams.get('sort'));
    const sort = requestedSort
      ? this.uiSortToBackend(requestedSort)
      : { sortBy: defaults.sortBy, sortOrder: defaults.sortOrder };
    const minPrice = this.nonNegativeNumber(queryParams.get('minPrice'));
    const maxPrice = this.nonNegativeNumber(queryParams.get('maxPrice'));
    const hasValidPriceRange = minPrice === null || maxPrice === null || minPrice <= maxPrice;
    const restoredCategoryFilters = this.decodeFilterMap(queryParams.get('cf'));
    for (const groupId of Object.keys(defaults.categoryFilters)) {
      delete restoredCategoryFilters[groupId];
    }

    return {
      ...defaults,
      ...sort,
      initialCategoryFilters: {
        ...this.decodeFilterMap(queryParams.get('icf')),
        ...defaults.initialCategoryFilters,
      },
      categoryFilters: {
        ...defaults.categoryFilters,
        ...restoredCategoryFilters,
      },
      attributeFilters: this.decodeFilterMap(queryParams.get('af')),
      minPrice: hasValidPriceRange ? minPrice : null,
      maxPrice: hasValidPriceRange ? maxPrice : null,
      hasActiveDiscount: this.queryParamToBool(queryParams.get('sale')) ? true : null,
      hasActiveStock: this.queryParamToBool(queryParams.get('stock')) ? true : null,
      page: requestedPage - 1,
    };
  }

  private syncRequestStateToUrl(state: ProductsRequestState): void {
    const context = this.currentContext();
    if (!context) return;

    const queryParams = this.queryParamsForState(state, context);
    const queryStateKey = this.queryStateKeyFromParams(queryParams);
    this.pendingInternalQueryStates.add(queryStateKey);

    try {
      void this.router
        .navigate([], {
          relativeTo: this.route,
          queryParams,
          queryParamsHandling: 'merge',
        })
        .then((navigated) => {
          if (!navigated) this.pendingInternalQueryStates.delete(queryStateKey);
        })
        .catch(() => this.pendingInternalQueryStates.delete(queryStateKey));
    } catch {
      this.pendingInternalQueryStates.delete(queryStateKey);
    }
  }

  private queryParamsForState(state: ProductsRequestState, context: RouteContext): Params {
    const initialCategoryFilters = Object.fromEntries(
      Object.entries(state.initialCategoryFilters).filter(
        ([groupId, valueIds]) =>
          !this.sameStringArray(valueIds, context.initialCategoryFilters[groupId] ?? []),
      ),
    );
    const userCategoryFilters = Object.fromEntries(
      Object.entries(state.categoryFilters).filter(
        ([groupId, valueIds]) =>
          !this.sameStringArray(valueIds, context.categoryFilters[groupId] ?? []),
      ),
    );
    const sortKey = this.backendSortToUi(state.sortBy, state.sortOrder);

    return {
      search: state.searchQuery || null,
      q: null,
      page: state.page > 0 ? state.page + 1 : null,
      sort: sortKey === 'preporucujemo' ? null : sortKey,
      stock: state.hasActiveStock === true ? 1 : null,
      sale: state.hasActiveDiscount === true ? 1 : null,
      minPrice: state.minPrice,
      maxPrice: state.maxPrice,
      cf: this.encodeFilterMap(userCategoryFilters),
      icf: this.encodeFilterMap(initialCategoryFilters),
      af: this.encodeFilterMap(state.attributeFilters),
    };
  }

  private encodeFilterMap(filters: Record<string, string[]>): string | null {
    const entries = Object.entries(filters)
      .map(([groupId, valueIds]) => [
        groupId,
        Array.from(new Set(valueIds.map((value) => String(value).trim()).filter(Boolean))).sort(),
      ] as const)
      .filter(([groupId, valueIds]) => !!groupId.trim() && valueIds.length > 0)
      .sort(([left], [right]) => left.localeCompare(right));

    return entries.length > 0 ? JSON.stringify(Object.fromEntries(entries)) : null;
  }

  private decodeFilterMap(value: string | null): Record<string, string[]> {
    if (!value || value.length > 8000) return {};

    try {
      const parsed: unknown = JSON.parse(value);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

      const filters: Record<string, string[]> = {};
      for (const [rawGroupId, rawValueIds] of Object.entries(parsed).slice(0, 30)) {
        const groupId = rawGroupId.trim();
        if (!groupId || groupId.length > 160 || !Array.isArray(rawValueIds)) continue;

        const valueIds = Array.from(
          new Set(
            rawValueIds
              .slice(0, 60)
              .map((item) => (typeof item === 'string' ? item.trim() : ''))
              .filter((item) => item.length > 0 && item.length <= 160),
          ),
        );
        if (valueIds.length > 0) filters[groupId] = valueIds;
      }
      return filters;
    } catch {
      return {};
    }
  }

  private requestStateKey(state: ProductsRequestState): string {
    return JSON.stringify({
      ...state,
      initialCategoryFilters: this.encodeFilterMap(state.initialCategoryFilters),
      initialAttributeFilters: this.encodeFilterMap(state.initialAttributeFilters),
      categoryFilters: this.encodeFilterMap(state.categoryFilters),
      attributeFilters: this.encodeFilterMap(state.attributeFilters),
    });
  }

  private queryStateKeyFromParamMap(queryParams: ParamMap): string {
    const value = (key: string): string => String(queryParams.get(key) ?? '');
    return JSON.stringify([
      String(queryParams.get('search') ?? queryParams.get('q') ?? '').trim(),
      value('page'),
      value('sort'),
      value('stock'),
      value('sale'),
      value('minPrice'),
      value('maxPrice'),
      value('cf'),
      value('icf'),
      value('af'),
    ]);
  }

  private queryStateKeyFromParams(queryParams: Params): string {
    const value = (key: string): string => String(queryParams[key] ?? '');
    return JSON.stringify([
      value('search'),
      value('page'),
      value('sort'),
      value('stock'),
      value('sale'),
      value('minPrice'),
      value('maxPrice'),
      value('cf'),
      value('icf'),
      value('af'),
    ]);
  }

  private sameStringArray(left: string[], right: string[]): boolean {
    if (left.length !== right.length) return false;
    const normalizedLeft = [...left].sort();
    const normalizedRight = [...right].sort();
    return normalizedLeft.every((value, index) => value === normalizedRight[index]);
  }

  private positiveInteger(value: string | null): number | null {
    if (!value || !/^\d+$/.test(value)) return null;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : null;
  }

  private nonNegativeNumber(value: string | null): number | null {
    if (value === null || value.trim() === '') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }

  private validSortKey(value: string | null): SortKey | null {
    if (
      value === 'preporucujemo' ||
      value === 'naziv_az' ||
      value === 'naziv_za' ||
      value === 'cijena_rastuce' ||
      value === 'cijena_opadajuce'
    ) {
      return value;
    }
    return null;
  }

  private handleRouteError(resolution: Exclude<RouteResolution, { ok: true }>): void {
    this.currentContext.set(null);
    this.requestState.set(null);
    this.response.set(null);
    this.loading.set(false);
    this.error.set(resolution.message);

    if (resolution.reason === 'catalog_unavailable') {
      this.seo.setPage({
        title: 'Katalog trenutno nije dostupan | Planeta',
        description: 'Podaci za katalog trenutno nisu dostupni. Molimo pokušajte ponovo kasnije.',
        path: '/catalog',
        noindex: true,
      });
      this.seo.clearStructuredData();
      return;
    }

    this.seo.setPage({
      title: 'Kategorija nije pronađena | Planeta',
      description: 'Tražena kategorija ne postoji ili je uklonjena iz ponude.',
      path: this.currentPath(),
      noindex: true,
    });
    this.seo.clearStructuredData();
  }

  private reapplySeo(): void {
    const context = this.currentContext();
    if (!this.seoContextReady || !context) return;

    if (context.searchMode) {
      this.applySearchSeo(context.searchQuery);
    } else {
      this.applySeo(context.genderSlug, context.categorySlug, context.subcategorySlug);
    }
  }

  private applySeo(genderSlug: string, categorySlug: string, subcategorySlug = ''): void {
    const path = this.currentPath();
    if (!genderSlug && !categorySlug) {
      const pinned = this.currentContext()?.labels?.pinned;
      this.seo.setPage({
        title: pinned ? `${pinned} | Planeta` : 'Svi proizvodi | Planeta',
        description: pinned
          ? `Pregled ponude za ${pinned} uz filtere po veličini i cijeni u Planeta webshopu.`
          : 'Pregled kompletne ponude uz filtere po brendu, veličini i cijeni u Planeta webshopu.',
        path,
        ogType: 'website',
      });
      return;
    }

    const labels = this.currentContext()?.labels;
    const genderLabel =
      labels?.gender || (genderSlug ? toLabel(fromSlug(genderSlug)) : labels ? '' : 'Proizvodi');
    const categoryLabel =
      labels?.category || (categorySlug ? toLabel(fromSlug(categorySlug)) : '');
    const subcategoryLabel =
      labels?.subcategory || (subcategorySlug ? toLabel(fromSlug(subcategorySlug)) : '');
    const joined = [genderLabel, categoryLabel, subcategoryLabel].filter(Boolean).join(' / ');

    this.seo.setPage({
      title: `${joined} | Planeta`,
      description: `Pregled ponude za ${joined.toLowerCase()} uz filtere po veličini, brendu i cijeni.`,
      path,
      ogType: 'website',
    });
  }

  private applySearchSeo(searchQuery: string): void {
    const encoded = encodeURIComponent(searchQuery);
    const path = this.currentPath();
    this.seo.setPage({
      title: `Rezultati pretrage za "${searchQuery}" | Planeta`,
      description: `Pregled rezultata pretrage za "${searchQuery}" u Planeta webshopu.`,
      path: `${path}?search=${encoded}`,
      ogType: 'website',
      noindex: true,
    });
  }

  private applyCollectionStructuredData(): void {
    const products = this.allProducts().slice(0, 12);
    if (!products.length) {
      this.seo.clearStructuredData();
      return;
    }

    const path = this.currentPath();
    const search = this.searchTerm();
    const withQuery = search ? `${path}?search=${encodeURIComponent(search)}` : path;

    const listItems = products.map((p, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      url: this.seo.absoluteUrl(`/product/${p.id}`),
      name: p.name,
    }));

    this.seo.setStructuredData({
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: this.heading() || 'Katalog',
      url: this.seo.absoluteUrl(withQuery),
      mainEntity: {
        '@type': 'ItemList',
        itemListElement: listItems,
      },
    });
  }

  private currentPath(): string {
    return this.router.url.split('?')[0] || '/catalog';
  }

  private selectedCategoryValueIds(groupId: string): Set<string> {
    const selected = this.requestState()?.categoryFilters?.[groupId] ?? [];
    return new Set(selected);
  }

  private selectedAttributeValueIds(groupId: string): Set<string> {
    const selected = this.requestState()?.attributeFilters?.[groupId] ?? [];
    return new Set(selected);
  }

  private uiSortToBackend(key: SortKey): { sortBy: SortBy; sortOrder: SortOrder } {
    if (key === 'naziv_az') return { sortBy: 'NAME', sortOrder: 'ASC' };
    if (key === 'naziv_za') return { sortBy: 'NAME', sortOrder: 'DESC' };
    if (key === 'cijena_rastuce') return { sortBy: 'PRICE', sortOrder: 'ASC' };
    if (key === 'cijena_opadajuce') return { sortBy: 'PRICE', sortOrder: 'DESC' };
    return { sortBy: 'PRIORITY', sortOrder: 'DESC' };
  }

  private backendSortToUi(sortBy: SortBy, sortOrder: SortOrder): SortKey {
    if (sortBy === 'PRICE' && sortOrder === 'ASC') return 'cijena_rastuce';
    if (sortBy === 'PRICE' && sortOrder === 'DESC') return 'cijena_opadajuce';
    if (sortBy === 'NAME' && sortOrder === 'ASC') return 'naziv_az';
    if (sortBy === 'NAME' && sortOrder === 'DESC') return 'naziv_za';
    return 'preporucujemo';
  }

  private mapVariantToProductCard(v: Variant): ProductCard {
    return mapVariantToProductCard(v);
  }

  /** Display names of the category values pinned by `icf`, e.g. "ADIDAS" for a brand link. */
  private pinnedCategoryLabel(rawFilters: string | null): Observable<string> {
    // `icf` comes from the URL and its keys end up in a request path: only ids are looked up,
    // and only as many groups as a heading can name.
    const groups = Object.entries(this.decodeFilterMap(rawFilters)).filter(([categoryId]) =>
      CATEGORY_ID.test(categoryId),
    );
    if (!groups.length || groups.length > 3) return of('');

    return forkJoin(
      groups.map(([categoryId, valueIds]) =>
        this.catalogApi.getCategoryValues(categoryId).pipe(
          map((values) =>
            valueIds.flatMap((valueId) => {
              const value = values.find((item) => item.id === valueId);
              if (!value) return [];
              const label = String(value.displayValue ?? '').trim() || toLabel(value.value);
              return label ? [label] : [];
            }),
          ),
          // The heading is a nicety: without a name the page still lists the pinned products.
          catchError(() => of<string[]>([])),
        ),
      ),
    ).pipe(
      map((labels) => {
        const unique = new Map<string, string>();
        for (const label of labels.flat()) {
          const key = this.normalizeKey(label);
          if (!unique.has(key)) unique.set(key, label);
        }
        // More than a few pinned values do not make a readable heading.
        return unique.size > 0 && unique.size <= 3 ? [...unique.values()].join(', ') : '';
      }),
    );
  }

  private displayLabel(value: ApiCategoryValue | null | undefined, slug: string): string {
    const display = String(value?.displayValue ?? '').trim();
    if (!display) return slug ? toLabel(fromSlug(slug)) : '';
    return display.charAt(0).toLocaleUpperCase('bs') + display.slice(1).toLocaleLowerCase('bs');
  }

  private normalizeKey(value: unknown): string {
    return String(value ?? '')
      .normalize('NFD')
      .replace(/\p{M}+/gu, '')
      .toUpperCase()
      .trim();
  }

  private queryParamToBool(value: string | null): boolean {
    const normalized = String(value ?? '')
      .trim()
      .toLowerCase();
    return normalized === '1' || normalized === 'true' || normalized === 'yes';
  }
}
