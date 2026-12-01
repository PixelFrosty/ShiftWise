import { Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService, Skill } from '../../core/api.service';
import { errorText } from '../../core/models';

@Component({
  selector: 'app-skill-selector',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="space-y-2" data-testid="skill-selector">
      <div class="flex items-center justify-between gap-2">
        <span class="block text-xs font-semibold text-slate-700 uppercase tracking-wider">{{ label }}</span>
        @if (selectedIds.length > 0) {
          <span class="text-[11px] font-medium text-brand-700">{{ selectedIds.length }} selected</span>
        }
      </div>

      <div class="flex flex-wrap gap-1.5">
        @for (skill of skills; track skill.id) {
          <button
            type="button"
            (click)="toggle(skill.id)"
            [attr.aria-pressed]="isSelected(skill.id)"
            [attr.data-testid]="'skill-chip-' + skill.id"
            class="px-2.5 py-1 rounded-full text-xs font-semibold border transition cursor-pointer"
            [class]="isSelected(skill.id)
              ? 'bg-brand-600 text-white border-brand-600 shadow-2xs'
              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'">
            @if (isSelected(skill.id)) {
              <span class="mr-1">&#10003;</span>
            }
            {{ skill.name }}
          </button>
        } @empty {
          <span class="text-xs text-slate-400 italic">{{ emptyText }}</span>
        }
      </div>

      @if (allowCreate) {
        <div class="flex items-center gap-2 pt-1">
          <input
            type="text"
            [(ngModel)]="newSkillName"
            [ngModelOptions]="{ standalone: true }"
            (keydown.enter)="$event.preventDefault(); quickAdd()"
            maxlength="255"
            placeholder="Quick add skill (e.g. Math)"
            class="h-8 flex-1 border border-slate-300 rounded-md px-2.5 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-brand-500"
            data-testid="quick-skill-input" />
          <button
            type="button"
            (click)="quickAdd()"
            [disabled]="creating || !newSkillName.trim()"
            class="h-8 px-3 rounded-md border border-brand-600 text-brand-700 hover:bg-brand-50 disabled:opacity-50 text-xs font-semibold cursor-pointer"
            data-testid="quick-skill-add">
            {{ creating ? 'Adding…' : '+ Add skill' }}
          </button>
        </div>
      }

      @if (createError) {
        <div class="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded px-2 py-1" data-testid="skill-selector-error">
          {{ createError }}
        </div>
      }
    </div>
  `
})
export class SkillSelectorComponent {
  private api = inject(ApiService);

  @Input() skills: Skill[] = [];
  @Input() selectedIds: number[] = [];
  @Input() allowCreate = true;
  @Input() label = 'Skills';
  @Input() emptyText = 'No company skills yet. Add one below.';

  @Output() selectedIdsChange = new EventEmitter<number[]>();
  @Output() skillCreated = new EventEmitter<Skill>();

  newSkillName = '';
  creating = false;
  createError = '';

  isSelected(skillId: number): boolean {
    return this.selectedIds.includes(skillId);
  }

  toggle(skillId: number): void {
    const next = this.isSelected(skillId)
      ? this.selectedIds.filter(id => id !== skillId)
      : [...this.selectedIds, skillId];
    this.selectedIdsChange.emit(next);
  }

  quickAdd(): void {
    const name = this.newSkillName.trim();
    if (!name || this.creating) { return; }

    const existing = this.skills.find(s => s.name.trim().toLowerCase() === name.toLowerCase());
    if (existing) {
      if (!this.isSelected(existing.id)) {
        this.selectedIdsChange.emit([...this.selectedIds, existing.id]);
      }
      this.newSkillName = '';
      this.createError = '';
      return;
    }

    this.creating = true;
    this.createError = '';
    this.api.createSkill({ name }).subscribe({
      next: created => {
        this.creating = false;
        this.newSkillName = '';
        this.skillCreated.emit(created);
        if (!this.isSelected(created.id)) {
          this.selectedIdsChange.emit([...this.selectedIds, created.id]);
        }
      },
      error: err => {
        this.creating = false;
        this.createError = errorText(err, 'Failed to add skill.');
      }
    });
  }
}
