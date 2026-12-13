import { Component, DestroyRef, inject, input, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Params, RouterLink } from '@angular/router';
import { CatalogApiService } from '../../../core/api/catalog-api.sevice';

@Component({
  selector: 'app-brands-slider',
  imports: [RouterLink],
  templateUrl: './brands-slider.html',
  styleUrl: './brands-slider.scss',
})
export class BrandsSlider implements OnInit {
  private readonly catalogApi = inject(CatalogApiService);
  private readonly destroyRef = inject(DestroyRef);

  readonly brands = signal<Array<{ id: string; name: string; queryParams: Params }>>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly layout = input<'marquee' | 'grid'>('marquee');

  ngOnInit(): void {
    this.catalogApi
      .getCategoryValuesByName('BREND')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          const categoryId = result?.categoryId ?? '';
          // Brand values that share a name are shown once and their ids travel together.
          const byName = new Map<string, { id: string; name: string; ids: string[] }>();
          for (const value of result?.values ?? []) {
            const name = String(value.displayValue ?? value.value ?? '').trim();
            if (!name) continue;

            const key = name.toLocaleUpperCase('bs-BA');
            const existing = byName.get(key);
            if (existing) existing.ids.push(value.id);
            else byName.set(key, { id: value.id, name, ids: [value.id] });
          }

          // The product search matches text against name, SKU and description only, never the
          // brand. A brand is the BREND category value, so the link pins that value the same way
          // the navigation does for its brand and sport entries.
          const brands = [...byName.values()].map(({ id, name, ids }) => ({
            id,
            name,
            queryParams: { icf: JSON.stringify({ [categoryId]: ids }) },
          }));
          this.brands.set(brands);
          this.error.set(result ? null : 'Kategorija brendova nije dostupna.');
          this.loading.set(false);
        },
        error: () => {
          this.brands.set([]);
          this.error.set('Brendove trenutno nije moguće učitati.');
          this.loading.set(false);
        },
      });
  }
}
