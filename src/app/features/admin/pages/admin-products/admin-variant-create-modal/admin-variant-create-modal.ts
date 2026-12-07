import { CommonModule } from '@angular/common';
import { DOCUMENT } from '@angular/common';
import {
  Component,
  DestroyRef,
  EventEmitter,
  HostListener,
  OnDestroy,
  OnInit,
  Output,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { FormControl } from '@angular/forms';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  debounceTime,
  distinctUntilChanged,
  finalize,
  map,
  of,
  startWith,
  switchMap,
  tap,
  catchError,
  forkJoin,
  Subject,
} from 'rxjs';

import { AdminProductsApi } from '../../../../../core/admin-api/admin-products-api';
import {
  AttributeDTO,
  AttributeValueDTO,
  CreateProductVariantDTO,
  Product,
} from '../../../../../core/admin-api/admin-products.models';
import { AdminAttributesApi } from '../../../../../core/admin-api/admin-attributes-api';
import { colorSwatchLabel, parseColorSwatch } from '../../../../../shared/utils/color-swatch';
import { ProductVariantPriority } from '../../../../../shared/data/product-variant-priority';
import { runtimeMediaUrl } from '../../../../../core/config/runtime-config.service';

type DropdownKey = 'color';

type FileItem = { _id: string; file: File };
type ProductVariantSummary = NonNullable<Product['variants']>[number];

@Component({
  selector: 'app-admin-variant-create-modal',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
  templateUrl: './admin-variant-create-modal.html',
  styleUrl: './admin-variant-create-modal.scss',
})
export class AdminVariantCreateModal implements OnInit, OnDestroy {
  private readonly fb = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);
  private readonly productsApi = inject(AdminProductsApi);
  private readonly attrApi = inject(AdminAttributesApi);
  private readonly document = inject(DOCUMENT);
  private readonly selectedProductRequests = new Subject<Product>();
  private bodyOverflowBeforeOpen = '';

  @Output() closed = new EventEmitter<void>();
  @Output() created = new EventEmitter<void>();

  readonly productSearch = new FormControl<string>('', { nonNullable: true });

  readonly productLoading = signal(false);
  readonly productError = signal<string | null>(null);
  readonly productResults = signal<Product[]>([]);

  readonly selectedProduct = signal<Product | null>(null);

  readonly variants = signal<ProductVariantSummary[]>([]);
  readonly variantsLoading = signal(false);
  readonly variantsLoaded = signal(false);
  readonly variantsError = signal<string | null>(null);

  readonly createFormOpen = signal(false);

  readonly formLoading = signal(false);
  readonly submitting = signal(false);
  readonly submitError = signal<string | null>(null);

  readonly colorOpen = signal(false);

  readonly attributes = signal<AttributeDTO[]>([]);
  readonly colorAttr = signal<AttributeDTO | null>(null);
  readonly sizeAttr = signal<AttributeDTO | null>(null);
  // Gender (POL) is a variant attribute without stock quantity.
  readonly genderAttr = signal<AttributeDTO | null>(null);

  readonly colorOptions = signal<AttributeValueDTO[]>([]);
  readonly sizeOptions = signal<AttributeValueDTO[]>([]);
  readonly genderOptions = signal<AttributeValueDTO[]>([]);

  readonly selectedSizes = signal<Record<string, { value: string; qty: number }>>({});

  readonly files = signal<FileItem[]>([]);
  readonly fileError = signal<string | null>(null);

  readonly productQuery = toSignal(
    this.productSearch.valueChanges.pipe(
      startWith(this.productSearch.value),
      map((v) => (v ?? '').trim()),
      debounceTime(300),
      distinctUntilChanged(),
    ),
    { initialValue: '' },
  );

  readonly canProductSearch = computed(() => this.productQuery().length >= 3);
  readonly hasProductResults = computed(() => this.productResults().length > 0);

  readonly form = this.fb.group({
    sku: this.fb.nonNullable.control(''),
    price: this.fb.nonNullable.control<number>(0, [Validators.required, Validators.min(0)]),
    isNew: this.fb.nonNullable.control<boolean>(true),
    isOutlet: this.fb.nonNullable.control<boolean>(false),
    priority: this.fb.nonNullable.control<ProductVariantPriority>('NONE'),

    colorValueId: this.fb.control<string | null>(null, [Validators.required]),
    genderValueId: this.fb.control<string | null>(null, [Validators.required]),
    displayImageName: this.fb.nonNullable.control<string>(''),
  });

  private readonly formStatusSig = toSignal(
    this.form.statusChanges.pipe(startWith(this.form.status)),
    { initialValue: this.form.status },
  );

  private readonly skuInputSig = toSignal(
    this.form.controls.sku.valueChanges.pipe(startWith(this.form.controls.sku.value)),
    { initialValue: this.form.controls.sku.value },
  );

  // The dropdown caption is a computed; it needs a signal source to follow the chosen colour.
  private readonly colorValueIdSig = toSignal(
    this.form.controls.colorValueId.valueChanges.pipe(
      startWith(this.form.controls.colorValueId.value),
    ),
    { initialValue: this.form.controls.colorValueId.value },
  );

  readonly duplicateSku = computed(() => {
    const target = this.normalizeSkuForCompare(this.skuInputSig());
    if (!target) return false;

    const productPrefix = this.normalizeSkuForCompare(this.selectedProduct()?.productSku);
    const fullTarget = productPrefix ? `${productPrefix}-${target}` : target;

    return this.variants().some((variant) => {
      const sku = this.normalizeSkuForCompare(variant.sku);
      const displaySku = this.normalizeSkuForCompare(variant.displaySku);
      return sku === target || sku === fullTarget || displaySku === target || displaySku === fullTarget;
    });
  });

  readonly invalid = computed(
    () =>
      this.submitting() ||
      !this.selectedProduct()?.id ||
      !this.variantsLoaded() ||
      this.formStatusSig() === 'INVALID' ||
      this.duplicateSku() ||
      this.sizesInvalid() ||
      this.files().length === 0,
  );

  readonly selectedColorLabel = computed(() => {
    const id = this.colorValueIdSig();
    if (!id) return null;

    const found = this.colorOptions().find((x) => x.id === id);
    const raw = found?.value ?? null;

    return raw ? this.colorLabel(raw) : null;
  });

  ngOnInit(): void {
    this.bodyOverflowBeforeOpen = this.document.body.style.overflow;
    this.document.body.style.overflow = 'hidden';
    this.bindProductSearch();
    this.bindSelectedProductLoading();
    this.loadAttributes();
  }

  ngOnDestroy(): void {
    this.document.body.style.overflow = this.bodyOverflowBeforeOpen;
  }

  private bindProductSearch(): void {
    this.productSearch.valueChanges
      .pipe(
        startWith(this.productSearch.value),
        map((v) => (v ?? '').trim()),
        debounceTime(300),
        distinctUntilChanged(),
        switchMap((q) => {
          this.productError.set(null);

          if (q.length < 3) {
            this.productResults.set([]);
            return of(null);
          }

          this.productLoading.set(true);

          return this.productsApi.searchProduct(q, 0, 10).pipe(
            tap((list) => {
              this.productResults.set(list ?? []);
            }),
            catchError((err) => {
              const msg =
                err?.status === 401 || err?.status === 403
                  ? 'Nemate dozvolu (provjeri admin token / role).'
                  : 'Greška pri pretrazi proizvoda.';
              this.productError.set(msg);
              this.productResults.set([]);
              return of(null);
            }),
            finalize(() => this.productLoading.set(false)),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();
  }

  private loadAttributes(): void {
    this.formLoading.set(true);

    this.attrApi
      .getAttributes()
      .pipe(
        catchError(() => of([] as AttributeDTO[])),
        switchMap((attrs) => {
          this.attributes.set(attrs ?? []);
          const color = (attrs ?? []).find((a) => this.isAttribute(a, 'BOJA')) ?? null;
          const size = (attrs ?? []).find((a) => this.isAttribute(a, 'VELICINA')) ?? null;
          const gender = (attrs ?? []).find((a) => this.isAttribute(a, 'POL')) ?? null;
          this.colorAttr.set(color);
          this.sizeAttr.set(size);
          this.genderAttr.set(gender);

          return forkJoin({
            genders: gender?.id
              ? this.attrApi
                  .getAttributeValues(gender.id)
                  .pipe(catchError(() => of([] as AttributeValueDTO[])))
              : of([] as AttributeValueDTO[]),
            colors: color?.id
              ? this.attrApi
                  .getAttributeValues(color.id)
                  .pipe(catchError(() => of([] as AttributeValueDTO[])))
              : of([] as AttributeValueDTO[]),
            sizes: size?.id
              ? this.attrApi
                  .getAttributeValues(size.id)
                  .pipe(catchError(() => of([] as AttributeValueDTO[])))
              : of([] as AttributeValueDTO[]),
          });
        }),
        finalize(() => this.formLoading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(({ colors, sizes, genders }) => {
        this.colorOptions.set(colors ?? []);
        this.sizeOptions.set(sizes ?? []);
        this.genderOptions.set(genders ?? []);
      });
  }

  private bindSelectedProductLoading(): void {
    this.selectedProductRequests
      .pipe(
        switchMap((product) => {
          this.selectedProduct.set(product);
          this.variants.set([]);
          this.variantsLoaded.set(false);
          this.variantsError.set(null);
          this.variantsLoading.set(true);

          return this.productsApi.getProduct(product.id).pipe(
            tap((details) => {
              this.selectedProduct.set(details);
              this.variants.set(details.variants ?? []);
              this.variantsLoaded.set(true);
            }),
            catchError((err) => {
              const msg =
                err?.status === 401 || err?.status === 403
                  ? 'Nemate dozvolu za učitavanje modela.'
                  : err?.status === 404
                    ? 'Izabrani proizvod više nije dostupan.'
                    : 'Greška pri učitavanju postojećih modela. Pokušajte ponovo.';
              this.variants.set([]);
              this.variantsError.set(msg);
              return of(null);
            }),
            finalize(() => this.variantsLoading.set(false)),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();
  }

  selectProduct(p: Product): void {
    this.createFormOpen.set(false);
    this.submitError.set(null);

    this.files.set([]);
    this.fileError.set(null);
    this.selectedSizes.set({});
    this.form.reset({
      sku: '',
      price: 0,
      isNew: true,
      isOutlet: false,
      priority: 'NONE',
      colorValueId: null,
      genderValueId: null,
      displayImageName: '',
    });

    this.selectedProductRequests.next(p);
  }

  retryVariants(): void {
    const product = this.selectedProduct();
    if (product) this.selectedProductRequests.next(product);
  }

  openCreateForm(): void {
    if (!this.selectedProduct()?.id) return;
    this.createFormOpen.set(true);
    this.submitError.set(null);
  }

  closeCreateForm(): void {
    if (this.submitting()) return;
    this.createFormOpen.set(false);
    this.submitError.set(null);
    this.closeAllDropdowns();
  }

  toggleDropdown(key: DropdownKey): void {
    if (key !== 'color') this.colorOpen.set(false);
    if (key === 'color') this.colorOpen.update((v) => !v);
  }

  selectColor(id: string): void {
    this.form.controls.colorValueId.setValue(id);
    this.form.controls.colorValueId.markAsTouched();
    this.form.controls.colorValueId.markAsDirty();
    this.form.controls.colorValueId.updateValueAndValidity({ emitEvent: true });
    this.colorOpen.set(false);
  }

  isSizeSelected(sizeValueId: string): boolean {
    return !!this.selectedSizes()[sizeValueId];
  }

  toggleSize(sizeValueId: string, valueLabel: string, checked: boolean): void {
    const current = { ...this.selectedSizes() };
    if (checked) {
      if (!current[sizeValueId]) current[sizeValueId] = { value: valueLabel, qty: 0 };
    } else {
      delete current[sizeValueId];
    }
    this.selectedSizes.set(current);
  }

  getSizeQty(sizeValueId: string): number {
    return this.selectedSizes()[sizeValueId]?.qty ?? 0;
  }

  setSizeQty(sizeValueId: string, raw: string): void {
    const qty = Number(raw);
    const current = { ...this.selectedSizes() };
    if (!current[sizeValueId]) return;
    current[sizeValueId] = {
      ...current[sizeValueId],
      qty: Number.isFinite(qty) ? Math.max(0, Math.floor(qty)) : 0,
    };
    this.selectedSizes.set(current);
  }

  onSkuInputBlur(): void {
    const control = this.form.controls.sku;
    const current = String(control.value ?? '').trim();
    if (current !== control.value) {
      control.setValue(current);
    }
  }

  sizesInvalid(): boolean {
    const entries = Object.entries(this.selectedSizes());
    if (entries.length === 0) return true;
    for (const [, v] of entries) {
      if (v.qty < 0 || !Number.isFinite(v.qty)) return true;
    }
    return false;
  }

  onFilesSelected(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const list = input.files;
    if (!list || list.length === 0) return;

    const accepted = new Set(['image/webp', 'image/jpeg']);
    const out: FileItem[] = [...this.files()];
    let rejected = 0;

    for (const f of Array.from(list)) {
      const typeOk = accepted.has(f.type);
      const extOk = /\.(webp|jpg|jpeg)$/i.test(f.name);
      if (!typeOk && !extOk) {
        rejected++;
        continue;
      }
      out.push({ _id: crypto.randomUUID(), file: f });
    }

    this.files.set(out);
    const selectedDisplayImage = this.form.controls.displayImageName.value;
    if (!selectedDisplayImage || !out.some((item) => item.file.name === selectedDisplayImage)) {
      this.form.controls.displayImageName.setValue(out[0]?.file.name ?? '');
    }
    this.fileError.set(rejected > 0 ? 'Neke slike nisu dodate (dozvoljeno: webp/jpg/jpeg).' : null);

    input.value = '';
  }

  removeFile(id: string): void {
    const removed = this.files().find((item) => item._id === id);
    const remaining = this.files().filter((item) => item._id !== id);
    this.files.set(remaining);
    if (removed?.file.name === this.form.controls.displayImageName.value) {
      this.form.controls.displayImageName.setValue(remaining[0]?.file.name ?? '');
    }
  }

  submit(): void {
    this.submitError.set(null);

    if (this.invalid()) {
      this.form.markAllAsTouched();
      return;
    }

    const product = this.selectedProduct();
    const colorAttr = this.colorAttr();
    const sizeAttr = this.sizeAttr();
    const genderAttr = this.genderAttr();

    if (!product?.id || !colorAttr?.id || !sizeAttr?.id || !genderAttr?.id) {
      this.submitError.set('Nedostaju podaci o atributima (BOJA/VELICINA/POL).');
      return;
    }

    const v = this.form.getRawValue();
    const finalSku = String(v.sku ?? '').trim();

    if (this.duplicateSku()) {
      this.submitError.set('Model sa ovim SKU kodom već postoji za izabrani proizvod.');
      this.form.controls.sku.markAsTouched();
      return;
    }

    const colorValueId = v.colorValueId!;
    const colorValue = this.colorOptions().find((x) => x.id === colorValueId)?.value ?? '';

    const genderValueId = v.genderValueId!;
    const genderValue = this.genderOptions().find((x) => x.id === genderValueId)?.value ?? '';

    const sizeEntries = Object.entries(this.selectedSizes());

    const attributes = [
      {
        attributeId: colorAttr.id,
        attributeName: colorAttr.name,
        attributeValueId: colorValueId,
        value: colorValue,
        quantity: 0,
      },
      {
        attributeId: genderAttr.id,
        attributeName: genderAttr.name,
        attributeValueId: genderValueId,
        value: genderValue,
        quantity: 0,
      },
      ...sizeEntries.map(([sizeValueId, meta]) => ({
        attributeId: sizeAttr.id,
        attributeName: sizeAttr.name,
        attributeValueId: sizeValueId,
        value: this.sizeOptionRawValue(sizeValueId) || meta.value,
        quantity: meta.qty,
      })),
    ];

    const dto: CreateProductVariantDTO = {
      productId: product.id,
      ...(finalSku ? { sku: finalSku } : {}),
      price: Number(v.price),
      isNew: !!v.isNew,
      isOutlet: !!v.isOutlet,
      priority: v.priority,
      attributes,
      displayImageName: (v.displayImageName ?? '').trim() || undefined,
    };

    const images = this.files().map((x) => x.file);

    this.submitting.set(true);

    this.productsApi
      .createVariantMultipart(dto, images)
      .pipe(
        finalize(() => this.submitting.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.createFormOpen.set(false);

          this.files.set([]);
          this.selectedSizes.set({});
          this.form.reset({
            sku: '',
            price: 0,
            isNew: true,
            isOutlet: false,
            priority: 'NONE',
            colorValueId: null,
            genderValueId: null,
            displayImageName: '',
          });

          this.retryVariants();
          this.created.emit();
        },
        error: (err) => {
          const msg =
            err?.status === 400
              ? 'Validacija nije prošla. Provjerite polja i pokušajte ponovo.'
              : err?.status === 401 || err?.status === 403
                ? 'Nemate dozvolu (provjeri admin token / role).'
                : 'Greška pri snimanju modela. Pokušajte ponovo.';
          this.submitError.set(msg);
        },
      });
  }

  onOverlayMouseDown(): void {
    this.close();
  }

  close(): void {
    if (this.submitting()) return;
    this.closed.emit();
  }

  closeAllDropdowns(): void {
    this.colorOpen.set(false);
  }

  @HostListener('document:click')
  onDocumentClick(): void {
    this.closeAllDropdowns();
  }

  @HostListener('document:keydown.escape')
  onEsc(): void {
    if (this.colorOpen()) {
      this.closeAllDropdowns();
      return;
    }
    this.close();
  }

  colorSwatch(v: string): string | null {
    return parseColorSwatch(v)?.background ?? null;
  }

  colorLabel(v: string): string {
    return colorSwatchLabel(v);
  }

  optionLabel(option: AttributeValueDTO): string {
    return String(option.displayValue ?? option.value ?? '').trim();
  }

  variantImageUrl(variant: ProductVariantSummary): string | null {
    const raw =
      variant.mainImageThumbnailUrl ??
      variant.mainImageWebUrl ??
      variant.mainImageName ??
      '';
    return runtimeMediaUrl(raw) || null;
  }

  private sizeOptionRawValue(valueId: string): string {
    return String(this.sizeOptions().find((x) => x.id === valueId)?.value ?? '').trim();
  }

  private isAttribute(attr: AttributeDTO | null | undefined, target: string): boolean {
    const normTarget = this.normalizeKey(target);
    return [attr?.name, attr?.displayValue].some(
      (value) => this.normalizeKey(value) === normTarget,
    );
  }

  private normalizeKey(value: unknown): string {
    return String(value ?? '')
      .normalize('NFD')
      .replace(/\p{M}+/gu, '')
      .toUpperCase()
      .trim();
  }

  private normalizeSkuForCompare(value: unknown): string {
    return String(value ?? '')
      .trim()
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toUpperCase();
  }
}
