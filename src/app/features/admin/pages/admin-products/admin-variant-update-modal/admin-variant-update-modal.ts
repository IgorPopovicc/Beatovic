import { CommonModule } from '@angular/common';
import {
  Component,
  EventEmitter,
  HostListener,
  Input,
  Output,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { catchError, finalize, forkJoin, of, startWith, switchMap } from 'rxjs';
import { toSignal } from '@angular/core/rxjs-interop';

import { AdminProductsApi } from '../../../../../core/admin-api/admin-products-api';
import { AdminAttributesApi } from '../../../../../core/admin-api/admin-attributes-api';
import { AdminDiscountsApi } from '../../../../../core/admin-api/admin-discount-api';

import {
  AttributeDTO,
  AttributeValueDTO,
  DiscountDTO,
  ProductAttribute,
  ProductImage,
  ProductVariant,
  UpdateProductVariantDTO,
} from '../../../../../core/admin-api/admin-products.models';

import { runtimeMediaUrl } from '../../../../../core/config/runtime-config.service';
import { colorSwatchLabel, parseColorSwatch } from '../../../../../shared/utils/color-swatch';
import { parseApiDateTime } from '../../../../../shared/utils/api-date';
import {
  ProductVariantPriority,
  isProductVariantPriority,
} from '../../../../../shared/data/product-variant-priority';

type FileItem = { _id: string; file: File };

type SizeMeta = {
  id: string;
  value: string;
  qty: number;
  attributeId: string;
  attributeName: string;
  attributeValueId: string;
};

@Component({
  selector: 'app-admin-variant-update-modal',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
  templateUrl: './admin-variant-update-modal.html',
  styleUrl: './admin-variant-update-modal.scss',
})
export class AdminVariantUpdateModal {
  private readonly fb = inject(FormBuilder);
  private readonly productsApi = inject(AdminProductsApi);
  private readonly attrApi = inject(AdminAttributesApi);
  private readonly discountsApi = inject(AdminDiscountsApi);

  private readonly _variantId = signal<string | null>(null);

  @Input({ required: true })
  set variantId(v: string) {
    this._variantId.set(v);
  }
  get variantId(): string {
    return this._variantId() ?? '';
  }

  @Output() closed = new EventEmitter<void>();
  @Output() updated = new EventEmitter<ProductVariant>();

  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);

  readonly details = signal<ProductVariant | null>(null);

  // ATTRS (ISTO KAO CREATE)
  readonly formLoading = signal(false);
  readonly attributes = signal<AttributeDTO[]>([]);
  readonly colorAttr = signal<AttributeDTO | null>(null);
  readonly sizeAttr = signal<AttributeDTO | null>(null);
  // Gender (POL) is a variant attribute without stock quantity.
  readonly genderAttr = signal<AttributeDTO | null>(null);
  readonly genderOptions = signal<AttributeValueDTO[]>([]);
  readonly colorOptions = signal<AttributeValueDTO[]>([]);
  readonly sizeOptions = signal<AttributeValueDTO[]>([]);

  // DISCOUNTS
  readonly discountsLoading = signal(false);
  readonly discountsError = signal<string | null>(null);
  readonly discounts = signal<DiscountDTO[]>([]);
  readonly discountsOpen = signal(false);
  readonly selectedDiscountIds = signal<Set<string>>(new Set());
  readonly initialDiscountVariantIdsByDiscountId = signal<Record<string, string>>({});

  // IMAGES
  readonly existingImages = signal<ProductImage[]>([]);
  readonly imageIdsToRemove = signal<Set<string>>(new Set());

  // FILES
  readonly files = signal<FileItem[]>([]);
  readonly fileError = signal<string | null>(null);

  // DROPDOWNS
  readonly colorsOpen = signal(false);
  readonly addSizeOpen = signal(false);

  // SELECTED
  readonly selectedColorValueId = signal<string>('');
  readonly selectedGenderValueId = signal<string>('');
  readonly selectedSizes = signal<Record<string, SizeMeta>>({});
  readonly selectedAddSizeValueId = signal<string>('');
  private readonly initialPriority = signal<ProductVariantPriority>('NONE');

  readonly form = this.fb.group({
    price: this.fb.nonNullable.control<number>(0, [Validators.required, Validators.min(0)]),
    isNew: this.fb.nonNullable.control<boolean>(false),
    isOutlet: this.fb.nonNullable.control<boolean>(false),
    priority: this.fb.nonNullable.control<ProductVariantPriority>('NONE'),
    displayImageName: this.fb.nonNullable.control<string>(''),
  });

  readonly sku = computed(() => this.details()?.displaySku ?? this.details()?.sku ?? '');

  constructor() {
    effect(() => {
      const id = this._variantId();
      if (!id) return;
      this.bootstrap(id);
    });
  }

  // ======= BOJA HELPERS =======
  colorLabel(raw: string): string {
    return colorSwatchLabel(raw);
  }

  colorSwatch(raw: string): string | null {
    return parseColorSwatch(raw)?.background ?? null;
  }

  // ======= LABELI ZA TEMPLATE =======
  readonly selectedColorLabel = computed(() => {
    const id = this.selectedColorValueId();
    if (!id) return 'Izaberi boju';
    const raw = this.colorOptions().find((x) => x.id === id)?.value ?? 'Izabrano';
    return this.colorLabel(raw);
  });

  readonly selectedColorSwatch = computed(() => {
    const id = this.selectedColorValueId();
    if (!id) return '#ffffff';
    const raw = this.colorOptions().find((x) => x.id === id)?.value ?? '';
    return this.colorSwatch(raw);
  });

  addSizePickedLabel(): string {
    const id = this.selectedAddSizeValueId();
    if (!id) return 'Izaberi veličinu';
    const raw = this.optionLabel(this.sizeOptions().find((x) => x.id === id)) || 'Izabrano';
    return raw;
  }

  // ======= BOOTSTRAP (DETAILS + ATTRS + DISCOUNTS) =======
  private bootstrap(variantId: string): void {
    this.loading.set(true);
    this.error.set(null);

    this.formLoading.set(true);
    this.discountsLoading.set(true);
    this.discountsError.set(null);

    forkJoin({
      details: this.productsApi.getVariantDetails(variantId).pipe(
        catchError((err) => {
          const msg =
            err?.status === 401 || err?.status === 403
              ? 'Nemate dozvolu (provjeri admin token / role).'
              : 'Greška pri učitavanju detalja modela.';
          this.error.set(msg);
          return of(null as ProductVariant | null);
        }),
      ),

      // ISTO KAO CREATE: getAttributes -> find BOJA/VELICINA -> getAttributeValues
      attrsPack: this.attrApi.getAttributes().pipe(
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
      ),

      discounts: this.discountsApi.getActiveDiscounts().pipe(
        catchError((err) => {
          const msg =
            err?.status === 401 || err?.status === 403
              ? 'Nemate dozvolu da učitate popuste.'
              : 'Greška pri učitavanju popusta.';
          this.discountsError.set(msg);
          return of([] as DiscountDTO[]);
        }),
      ),
    })
      .pipe(
        finalize(() => {
          this.loading.set(false);
          this.formLoading.set(false);
          this.discountsLoading.set(false);
        }),
      )
      .subscribe(({ details, attrsPack, discounts }) => {
        this.colorOptions.set(attrsPack?.colors ?? []);
        this.sizeOptions.set(attrsPack?.sizes ?? []);
        this.genderOptions.set(attrsPack?.genders ?? []);

        this.discounts.set(discounts ?? []);
        this.initialDiscountVariantIdsByDiscountId.set({});

        if (!details) return;

        this.details.set(details);

        const imgs = (details.images ?? []).map((img) => ({
          ...img,
          url: this.toFullMediaUrl(
            img.thumbnailUrl ?? img.webUrl ?? img.url ?? img.originalUrl ?? '',
          ),
        }));
        this.existingImages.set(imgs);

        this.imageIdsToRemove.set(new Set());
        this.files.set([]);
        this.fileError.set(null);

        const priority = isProductVariantPriority(details.displayRank)
          ? details.displayRank
          : 'NONE';
        this.initialPriority.set(priority);

        this.form.reset({
          price: this.resolveEditableBasePrice(details),
          isNew: !!details.new,
          isOutlet: !!details.outlet,
          priority,
          displayImageName: '',
        });

        this.hydrateFromVariant(details);

        this.selectedAddSizeValueId.set('');
        this.closeAllDropdowns();
      });
  }

  private hydrateFromVariant(details: ProductVariant): void {
    const colorAttr = this.colorAttr();
    const sizeAttr = this.sizeAttr();

    // color
    const color = (details.attributes ?? []).find((a) =>
      this.isColorAttributeEntry(a, colorAttr?.id),
    );
    if (color?.attributeValueId) {
      this.selectedColorValueId.set(color.attributeValueId);
    } else {
      this.selectedColorValueId.set('');
    }

    // gender (optional on legacy variants that were created before POL became an attribute)
    this.selectedGenderValueId.set(
      String(this.findGenderEntry(details, this.genderAttr()?.id)?.attributeValueId ?? ''),
    );

    // sizes
    const sizeMap: Record<string, SizeMeta> = {};

    for (const a of details.attributes ?? []) {
      if (!this.isSizeAttributeEntry(a, sizeAttr?.id)) continue;

      const valueId = a.attributeValueId;
      if (!valueId) continue;
      const label =
        this.optionLabel(this.sizeOptions().find((x) => x.id === valueId)) ||
        (a.displayValue ?? a.value ?? '');

      sizeMap[valueId] = {
        id: a.id ?? crypto.randomUUID(),
        value: label,
        qty: Number(a.quantity ?? 0),
        attributeId: a.attributeId ?? sizeAttr?.id ?? '',
        attributeName: a.attributeName ?? 'VELICINA',
        attributeValueId: valueId,
      };
    }

    this.selectedSizes.set(sizeMap);

    // discounts (ako ih ima na details-u)
    const selected = new Set<string>();
    const byDiscountId: Record<string, string> = {};

    for (const ad of details.activeDiscounts ?? []) {
      const discountId = String(ad?.discountId ?? ad?.id ?? '').trim();
      const discountVariantId = String(ad?.id ?? '').trim();
      if (!discountId) continue;

      selected.add(discountId);
      if (discountVariantId) {
        byDiscountId[discountId] = discountVariantId;
      }
    }

    this.selectedDiscountIds.set(selected);
    this.initialDiscountVariantIdsByDiscountId.set(byDiscountId);
  }

  private toFullMediaUrl(url: string): string {
    return runtimeMediaUrl(url);
  }

  // ======= DROPDOWNS =======
  toggleColorsDropdown(): void {
    this.colorsOpen.update((v) => !v);
  }
  selectColor(valueId: string): void {
    this.selectedColorValueId.set(valueId);
    this.colorsOpen.set(false);
  }

  toggleAddSizeDropdown(): void {
    this.addSizeOpen.update((v) => !v);
  }
  pickSizeToAdd(valueId: string): void {
    this.selectedAddSizeValueId.set(valueId);
    this.addSizeOpen.set(false);
  }

  confirmAddPickedSize(): void {
    const valueId = this.selectedAddSizeValueId();
    if (!valueId) return;

    const current = { ...this.selectedSizes() };
    if (current[valueId]) return;

    const sizeAttr = this.sizeAttr();
    const label = this.optionLabel(this.sizeOptions().find((x) => x.id === valueId));

    current[valueId] = {
      id: crypto.randomUUID(),
      value: label,
      qty: 0,
      attributeId: sizeAttr?.id ?? '',
      attributeName: sizeAttr?.name ?? 'VELICINA',
      attributeValueId: valueId,
    };

    this.selectedSizes.set(current);
    this.selectedAddSizeValueId.set('');
  }

  removeSize(sizeValueId: string): void {
    const current = { ...this.selectedSizes() };
    if (!current[sizeValueId]) return;
    delete current[sizeValueId];
    this.selectedSizes.set(current);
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

  // ======= VALIDACIJA SIZE =======
  readonly sizesInvalid = computed(() => {
    const entries = Object.entries(this.selectedSizes());
    if (entries.length === 0) return true;
    for (const [, v] of entries) {
      if (!Number.isFinite(v.qty) || v.qty < 0) return true;
    }
    return false;
  });

  private readonly formStatusSig = toSignal(
    this.form.statusChanges.pipe(startWith(this.form.status)),
    { initialValue: this.form.status },
  );

  readonly invalid = computed(
    () => this.saving() || this.formStatusSig() === 'INVALID' || this.sizesInvalid(),
  );

  // ======= EXISTING IMAGES REMOVE =======
  toggleRemoveImage(imageId: string): void {
    const set = new Set(this.imageIdsToRemove());
    if (set.has(imageId)) set.delete(imageId);
    else set.add(imageId);
    this.imageIdsToRemove.set(set);
  }

  isImageMarkedForRemoval(imageId: string): boolean {
    return this.imageIdsToRemove().has(imageId);
  }

  // ======= FILES =======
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
    this.fileError.set(rejected > 0 ? 'Neke slike nisu dodate (dozvoljeno: webp/jpg/jpeg).' : null);

    const currentDisplay = this.form.controls.displayImageName.value;
    if (currentDisplay && !this.newImageNameOptions().includes(currentDisplay)) {
      this.form.controls.displayImageName.setValue('');
    }

    input.value = '';
  }

  removeFile(id: string): void {
    const updated = this.files().filter((x) => x._id !== id);
    this.files.set(updated);

    const currentDisplay = this.form.controls.displayImageName.value;
    if (currentDisplay && !updated.some((x) => x.file.name === currentDisplay)) {
      this.form.controls.displayImageName.setValue('');
    }
  }

  readonly newImageNameOptions = computed(() => this.files().map((x) => x.file.name));

  setDisplayImageName(name: string): void {
    this.form.controls.displayImageName.setValue(name);
  }

  clearDisplayImageName(): void {
    this.form.controls.displayImageName.setValue('');
  }

  // ======= DISCOUNTS =======
  toggleDiscountsDropdown(): void {
    this.discountsOpen.update((v) => !v);
  }

  isDiscountSelected(id: string): boolean {
    return this.selectedDiscountIds().has(id);
  }

  toggleDiscount(id: string, checked: boolean): void {
    const next = new Set(this.selectedDiscountIds());
    if (checked) next.add(id);
    else next.delete(id);
    this.selectedDiscountIds.set(next);
  }

  clearDiscounts(): void {
    this.selectedDiscountIds.set(new Set<string>());
    this.discountsOpen.set(false);
  }

  selectedDiscountLabel(): string {
    const all = this.discounts();
    const ids = Array.from(this.selectedDiscountIds());
    if (ids.length === 0) return 'Bez popusta';

    const labels = ids
      .map((id) => all.find((d) => d.id === id))
      .filter(Boolean)
      .map((d) => this.discountLabel(d!));

    return labels.length ? labels.join(', ') : `${ids.length} izabrano`;
  }

  discountLabel(d: DiscountDTO): string {
    const value = d.type === 'PERCENTAGE' ? `${Number(d.value)}%` : `${Number(d.value)} KM`;
    const s = this.formatDateTime(d.startDate);
    const e = this.formatDateTime(d.endDate);
    return `${value} — ${d.description} (${s} → ${e})`;
  }

  formatDateTime(iso: string): string {
    if (!iso) return '-';
    try {
      return new Intl.DateTimeFormat('bs-BA', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }).format(parseApiDateTime(iso) ?? new Date(iso));
    } catch {
      return iso;
    }
  }

  private buildAttributeDiff(
    details: ProductVariant,
    colorAttr: AttributeDTO,
    sizeAttr: AttributeDTO,
    colorValueId: string,
    genderAttr: AttributeDTO | null = null,
    genderValueId = '',
  ): { attributesToAdd: ProductAttribute[]; attributeVariantIdsToRemove: string[] } {
    const existing = details.attributes ?? [];
    const existingColor = existing.find((a) => this.isColorAttributeEntry(a, colorAttr.id));

    const existingSizesByValueId = new Map<string, ProductAttribute>();
    for (const attr of existing) {
      if (!this.isSizeAttributeEntry(attr, sizeAttr.id)) continue;
      const valueId = String(attr.attributeValueId ?? '').trim();
      if (!valueId) continue;
      existingSizesByValueId.set(valueId, attr);
    }

    const attributesToAdd: ProductAttribute[] = [];
    const toRemove = new Set<string>();

    const rawColorValue = this.colorOptions().find((x) => x.id === colorValueId)?.value ?? '';

    // Replacing a gender needs both the new attribute and the old variant-attribute ID removed.
    if (genderAttr?.id && genderValueId) {
      const existingGender = this.findGenderEntry(details, genderAttr.id);
      if (!existingGender || existingGender.attributeValueId !== genderValueId) {
        if (existingGender?.id) toRemove.add(existingGender.id);
        attributesToAdd.push({
          id: crypto.randomUUID(),
          attributeId: genderAttr.id,
          attributeName: genderAttr.name,
          attributeValueId: genderValueId,
          value: this.genderOptions().find((x) => x.id === genderValueId)?.value ?? '',
          quantity: 0,
        });
      }
    }

    if (!existingColor || existingColor.attributeValueId !== colorValueId) {
      if (existingColor?.id) toRemove.add(existingColor.id);
      attributesToAdd.push({
        id: crypto.randomUUID(),
        attributeId: colorAttr.id,
        attributeName: colorAttr.name,
        attributeValueId: colorValueId,
        value: rawColorValue,
        quantity: 0,
      });
    }

    const selectedSizes = Object.values(this.selectedSizes());
    const selectedSizeIds = new Set<string>(selectedSizes.map((s) => s.attributeValueId));

    for (const size of selectedSizes) {
      const old = existingSizesByValueId.get(size.attributeValueId);
      const nextQty = Number(size.qty ?? 0);
      const oldQty = Number(old?.quantity ?? 0);

      if (!old || oldQty !== nextQty) {
        if (old?.id) toRemove.add(old.id);
        attributesToAdd.push({
          id: crypto.randomUUID(),
          attributeId: size.attributeId || sizeAttr.id,
          attributeName: size.attributeName || sizeAttr.name,
          attributeValueId: size.attributeValueId,
          value: this.sizeOptionRawValue(size.attributeValueId) || size.value,
          quantity: nextQty,
        });
      }
    }

    for (const [valueId, old] of existingSizesByValueId.entries()) {
      if (!selectedSizeIds.has(valueId) && old.id) {
        toRemove.add(old.id);
      }
    }

    return {
      attributesToAdd,
      attributeVariantIdsToRemove: Array.from(toRemove),
    };
  }

  private buildDiscountDiff(): {
    discountIdsToAdd: string[];
    discountVariantIdsToRemove: string[];
  } {
    const selected = this.selectedDiscountIds();
    const initialMap = this.initialDiscountVariantIdsByDiscountId();
    const initialDiscountIds = new Set(Object.keys(initialMap));

    const discountIdsToAdd: string[] = [];
    for (const discountId of selected) {
      if (!initialDiscountIds.has(discountId)) {
        discountIdsToAdd.push(discountId);
      }
    }

    const discountVariantIdsToRemove: string[] = [];
    for (const discountId of initialDiscountIds) {
      if (selected.has(discountId)) continue;
      const relationId = initialMap[discountId];
      if (relationId) {
        discountVariantIdsToRemove.push(relationId);
      }
    }

    return { discountIdsToAdd, discountVariantIdsToRemove };
  }

  // ======= SUBMIT =======
  submit(): void {
    this.error.set(null);

    if (this.invalid()) {
      this.form.markAllAsTouched();
      return;
    }

    const d = this.details();
    const colorAttr = this.colorAttr();
    const sizeAttr = this.sizeAttr();

    if (!d?.id) {
      this.error.set('Nedostaje ID varijante.');
      return;
    }
    if (!colorAttr?.id || !sizeAttr?.id) {
      this.error.set('Nedostaju atributi BOJA/VELICINA (provjeri getAttributes).');
      return;
    }

    const colorValueId = this.selectedColorValueId();
    if (!colorValueId) {
      this.error.set('Boja je obavezna.');
      return;
    }

    const v = this.form.getRawValue();
    const attributeDiff = this.buildAttributeDiff(
      d,
      colorAttr,
      sizeAttr,
      colorValueId,
      this.genderAttr(),
      this.selectedGenderValueId(),
    );
    const discountDiff = this.buildDiscountDiff();

    const dto: UpdateProductVariantDTO = {
      id: d.id,
      price: Number(v.price),
      isNew: !!v.isNew,
      isOutlet: !!v.isOutlet,
    };

    if (v.priority !== this.initialPriority()) {
      dto.priority = v.priority;
    }

    if (attributeDiff.attributesToAdd.length > 0) {
      dto.attributesToAdd = attributeDiff.attributesToAdd;
    }
    if (attributeDiff.attributeVariantIdsToRemove.length > 0) {
      dto.attributeVariantIdsToRemove = attributeDiff.attributeVariantIdsToRemove;
    }
    if (discountDiff.discountIdsToAdd.length > 0) {
      dto.discountIdsToAdd = discountDiff.discountIdsToAdd;
    }
    if (discountDiff.discountVariantIdsToRemove.length > 0) {
      dto.discountVariantIdsToRemove = discountDiff.discountVariantIdsToRemove;
    }

    const removeIds = Array.from(this.imageIdsToRemove());
    if (removeIds.length > 0) dto.imageIdsToRemove = removeIds;

    const displayName = (v.displayImageName ?? '').trim();
    if (displayName && this.newImageNameOptions().includes(displayName)) {
      dto.displayImageName = displayName;
    }

    const imagesToAdd = this.files().map((x) => x.file);

    this.saving.set(true);

    this.productsApi
      .updateVariantMultipart(dto, imagesToAdd)
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: (updatedVariant) => {
          this.updated.emit(updatedVariant);
          this.close();
        },
        error: (err) => {
          const msg =
            err?.status === 400
              ? 'Validacija nije prošla. Provjerite polja i pokušajte ponovo.'
              : err?.status === 415
                ? 'Unsupported Media Type. Ne postavljaj ručno Content-Type; mora FormData.'
                : err?.status === 401 || err?.status === 403
                  ? 'Nemate dozvolu (provjeri admin token / role).'
                  : 'Greška pri update-u modela. Pokušajte ponovo.';
          this.error.set(msg);
        },
      });
  }

  close(): void {
    if (this.saving()) return;
    this.closed.emit();
  }

  closeAllDropdowns(): void {
    this.discountsOpen.set(false);
    this.colorsOpen.set(false);
    this.addSizeOpen.set(false);
  }

  @HostListener('document:click')
  onDocClick(): void {
    this.closeAllDropdowns();
  }

  @HostListener('document:keydown.escape')
  onEsc(): void {
    this.close();
  }

  optionLabel(option: AttributeValueDTO | null | undefined): string {
    return String(option?.displayValue ?? option?.value ?? '').trim();
  }

  private sizeOptionRawValue(valueId: string): string {
    return String(this.sizeOptions().find((x) => x.id === valueId)?.value ?? '').trim();
  }

  private isAttribute(attr: AttributeDTO | null | undefined, target: string): boolean {
    const normTarget = this.normalizeKey(target);
    return [attr?.name, attr?.displayValue].some((value) => this.normalizeKey(value) === normTarget);
  }

  private findGenderEntry(
    details: ProductVariant,
    genderAttrId?: string,
  ): ProductAttribute | undefined {
    return (details.attributes ?? []).find(
      (attr) =>
        (!!genderAttrId && String(attr.attributeId ?? '').trim() === genderAttrId) ||
        this.normalizeKey(attr.attributeName) === 'POL',
    );
  }

  private isColorAttributeEntry(attr: ProductAttribute, colorAttrId?: string): boolean {
    if (colorAttrId && String(attr.attributeId ?? '').trim() === colorAttrId) return true;
    return (
      this.normalizeKey(attr.attributeName) === 'BOJA' ||
      this.normalizeKey(attr.attributeDisplayValue) === 'BOJA'
    );
  }

  private isSizeAttributeEntry(attr: ProductAttribute, sizeAttrId?: string): boolean {
    if (sizeAttrId && String(attr.attributeId ?? '').trim() === sizeAttrId) return true;
    return (
      this.normalizeKey(attr.attributeName) === 'VELICINA' ||
      this.normalizeKey(attr.attributeDisplayValue) === 'VELICINA'
    );
  }

  private normalizeKey(value: unknown): string {
    return String(value ?? '')
      .normalize('NFD')
      .replace(/\p{M}+/gu, '')
      .toUpperCase()
      .trim();
  }

  private resolveEditableBasePrice(details: ProductVariant): number {
    const originalPrice = Number(details?.originalPrice);
    if (Number.isFinite(originalPrice) && originalPrice >= 0) return originalPrice;

    // Defensive fallback for legacy payloads that might expose a generic "price".
    const legacyPrice = Number((details as ProductVariant & { price?: unknown })?.price);
    if (Number.isFinite(legacyPrice) && legacyPrice >= 0) return legacyPrice;

    const finalPrice = Number(details?.finalPrice);
    if (Number.isFinite(finalPrice) && finalPrice >= 0) return finalPrice;

    return 0;
  }
}
