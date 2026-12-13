import { DOCUMENT } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { adminApiErrorMessage } from '../../../../../core/admin-api/admin-api-error';
import { AdminAttributesApi } from '../../../../../core/admin-api/admin-attributes-api';
import {
  AssignSizeFilterGroupDTO,
  AttributeValueDTO,
} from '../../../../../core/admin-api/admin-products.models';
import { compareSizeLabels, formatSizeLabel } from '../../../../../shared/utils/size-label';

const LINK_FAILED = 'Povezivanje nije uspjelo. Pokušajte ponovo.';

let nextDialogId = 0;

/**
 * Customer label of the group a value belongs to, or null when it has no group. The backend never
 * stores a group without a label, so the label alone tells the two cases apart.
 */
function groupLabel(option: AttributeValueDTO): string | null {
  return (option.filterGroupLabel ?? '').trim() || null;
}

/**
 * Links one original size record to the standard group of an equivalent record.
 *
 * The backend cannot undo the link, move a value to another group or rename a group, so the dialog
 * asks for an explicit confirmation. The parent renders it only while a link is in progress.
 */
@Component({
  selector: 'app-admin-size-group-link',
  standalone: true,
  imports: [],
  templateUrl: './admin-size-group-link.html',
  styleUrl: './admin-size-group-link.scss',
})
export class AdminSizeGroupLink {
  private readonly api = inject(AdminAttributesApi);
  private readonly destroyRef = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);

  /** The size value being linked. It has no group yet. */
  readonly value = input.required<AttributeValueDTO>();
  /** Every value of the size attribute as original records. May include `value` itself. */
  readonly options = input.required<AttributeValueDTO[]>();

  /** Emitted once, after the backend accepted the link. */
  readonly linked = output<AttributeValueDTO | null>();
  /** Emitted on cancel, backdrop click or Escape. */
  readonly closed = output<void>();

  private readonly dialog = viewChild<ElementRef<HTMLElement>>('dialog');
  private readonly referenceSelect = viewChild<ElementRef<HTMLSelectElement>>('referenceSelect');

  private readonly uid = `size-group-link-${nextDialogId++}`;
  readonly titleId = `${this.uid}-title`;
  readonly notesId = `${this.uid}-notes`;
  readonly selectId = `${this.uid}-reference`;
  readonly labelInputId = `${this.uid}-label`;
  readonly labelConflictId = `${this.uid}-label-conflict`;

  /**
   * Stays true after a successful link. The parent removes the dialog then, and the link must not
   * be sent a second time while it does.
   */
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly confirmed = signal(false);

  // null until the administrator makes a choice, so the suggestion and the prefill stay derived.
  private readonly pickedReferenceId = signal<string | null>(null);
  private readonly typedLabel = signal<string | null>(null);

  /** Every other value, equivalent spellings next to each other. One entry per original record. */
  readonly candidates = computed(() => {
    const ownId = this.value().id;
    const sortKey = (option: AttributeValueDTO) => groupLabel(option) ?? option.value;

    return this.options()
      .filter((option) => option.id !== ownId)
      .sort((a, b) => compareSizeLabels(sortKey(a), sortKey(b)) || a.value.localeCompare(b.value));
  });

  /** The formatter only proposes a match. Nothing is sent before the administrator confirms. */
  private readonly suggestedReferenceId = computed(() => {
    const target = formatSizeLabel(this.value().value);
    if (!target) return '';

    const candidates = this.candidates();
    const grouped = candidates.find((option) => groupLabel(option) === target);
    if (grouped) return grouped.id;

    const lookalike = candidates.find(
      (option) => groupLabel(option) === null && formatSizeLabel(option.value) === target,
    );
    return lookalike?.id ?? '';
  });

  /** Id of the chosen original record, or '' when nothing is chosen. */
  readonly referenceId = computed(() => {
    const picked = this.pickedReferenceId();
    if (picked !== null && this.candidates().some((option) => option.id === picked)) return picked;
    return this.suggestedReferenceId();
  });

  readonly reference = computed(() => {
    const id = this.referenceId();
    return this.candidates().find((option) => option.id === id) ?? null;
  });

  /** Label of the chosen record's group, or null when a new group has to be created. */
  readonly referenceGroupLabel = computed(() => {
    const reference = this.reference();
    return reference ? groupLabel(reference) : null;
  });

  /** Label for a new group. Prefilled with the standard spelling and editable. */
  readonly label = computed(() => this.typedLabel() ?? formatSizeLabel(this.value().value));

  /**
   * The backend does not enforce unique labels. A second group with an existing label would give
   * customers two identical options, so that case is stopped here.
   */
  readonly labelConflict = computed(() => {
    const reference = this.reference();
    if (!reference || groupLabel(reference) !== null) return false;

    const typed = this.label().trim().toLowerCase();
    if (!typed) return false;
    return this.options().some((option) => groupLabel(option)?.toLowerCase() === typed);
  });

  readonly canSubmit = computed(() => {
    if (this.busy() || !this.confirmed()) return false;

    const reference = this.reference();
    if (!reference) return false;
    if (groupLabel(reference) !== null) return true;
    return this.label().trim().length > 0 && !this.labelConflict();
  });

  private opener: HTMLElement | null = null;
  private pressStartedInside = false;

  constructor() {
    afterNextRender(() => {
      this.opener = this.document.activeElement as HTMLElement | null;
      this.referenceSelect()?.nativeElement.focus();
    });

    this.destroyRef.onDestroy(() => {
      if (this.opener?.isConnected) this.opener.focus();
    });
  }

  optionText(option: AttributeValueDTO): string {
    const label = groupLabel(option);
    return label ? `${option.value}, kupac vidi: ${label}` : `${option.value}, bez grupe`;
  }

  onReferenceChange(valueId: string): void {
    if (this.busy()) return;
    this.pickedReferenceId.set(String(valueId ?? ''));
    this.error.set(null);
  }

  onLabelInput(text: string): void {
    if (this.busy()) return;
    this.typedLabel.set(String(text ?? ''));
    this.error.set(null);
  }

  onConfirmedChange(checked: boolean): void {
    if (this.busy()) return;
    this.confirmed.set(!!checked);
  }

  submit(): void {
    const reference = this.reference();
    if (!reference || !this.canSubmit()) return;

    const body: AssignSizeFilterGroupDTO = { referenceValueId: reference.id };
    // An existing group keeps its label. The backend rejects a label that differs from it.
    if (groupLabel(reference) === null) body.label = this.label().trim();

    // The controls are disabled next. Focus has to stay inside the dialog, otherwise Escape would
    // reach the parent modal and close it while the request is running.
    this.dialog()?.nativeElement.focus();
    this.busy.set(true);
    this.error.set(null);

    this.api
      .assignSizeFilterGroup(this.value().id, body)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => this.linked.emit(result),
        error: (err: unknown) => {
          this.busy.set(false);
          this.error.set(adminApiErrorMessage(err, LINK_FAILED));
        },
      });
  }

  cancel(): void {
    if (this.busy()) return;
    this.closed.emit();
  }

  onBackdropMouseDown(event: MouseEvent): void {
    // The parent modal closes on a mousedown that reaches its own overlay.
    event.stopPropagation();
    this.pressStartedInside = event.target !== event.currentTarget;
    // Keeps focus in the dialog, so a later Escape still passes through its keydown handler.
    if (!this.pressStartedInside) event.preventDefault();
  }

  onBackdropClick(event: MouseEvent): void {
    event.stopPropagation();

    // A text selection dragged out of the dialog ends as a click on the backdrop.
    const draggedOut = this.pressStartedInside;
    this.pressStartedInside = false;

    if (event.target !== event.currentTarget || draggedOut) return;
    this.cancel();
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      // The parent modal listens for Escape on the document. It must stay open, also while busy.
      event.stopPropagation();
      this.cancel();
      return;
    }

    if (event.key === 'Tab') this.keepFocusInside(event);
  }

  /**
   * The dialog's own form exists to own the fields: without it, Enter in a field would submit the
   * parent modal's form and save the variant. Linking happens only through the submit button.
   */
  onFormSubmit(event: Event): void {
    event.preventDefault();
    // A submit event bubbles, and the parent modal's form listens for it.
    event.stopPropagation();
  }

  /** Tab leaving the dialog would land in the parent modal, where Escape closes that modal. */
  private keepFocusInside(event: KeyboardEvent): void {
    const dialog = this.dialog()?.nativeElement;
    if (!dialog) return;

    const focusable = Array.from(
      dialog.querySelectorAll<HTMLElement>('select:enabled, input:enabled, button:enabled'),
    );
    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = this.document.activeElement;

    if (event.shiftKey && (active === first || active === dialog)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }
}
