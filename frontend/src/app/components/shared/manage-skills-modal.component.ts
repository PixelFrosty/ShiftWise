import { Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService, Skill } from '../../core/api.service';
import { errorText } from '../../core/models';

@Component({
  selector: 'app-manage-skills-modal',
  standalone: true,
  imports: [FormsModule],
  template: `
    @if (open) {
      <div class="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4" (click)="close()">
        <div class="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-xl w-full overflow-hidden max-h-[90vh] flex flex-col"
             (click)="$event.stopPropagation()"
             role="dialog"
             aria-label="Manage Skills"
             data-testid="manage-skills-modal">
          <div class="p-5 border-b border-slate-100 flex items-center justify-between gap-3">
            <div>
              <h2 class="text-lg font-bold text-slate-900">Manage Company Skills</h2>
              <p class="text-xs text-slate-500 mt-0.5">Create, rename, or remove skills assigned to employees and required for tasks.</p>
            </div>
            <button type="button" (click)="close()" class="text-2xl leading-none text-slate-400 hover:text-slate-700 cursor-pointer" aria-label="Close">&times;</button>
          </div>

          <div class="p-5 space-y-4 overflow-y-auto">
            @if (error) {
              <div class="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs font-medium" data-testid="manage-skills-error">
                {{ error }}
              </div>
            }

            <!-- Add New Skill -->
            <form (ngSubmit)="createSkill()" class="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5" data-testid="create-skill-form">
              <div class="text-xs font-bold uppercase tracking-wider text-slate-600">Add New Skill</div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  [(ngModel)]="newName"
                  name="newSkillName"
                  maxlength="255"
                  placeholder="Skill name (e.g. CPR Certified)"
                  required
                  class="h-9 border border-slate-300 rounded-lg px-3 text-sm bg-white"
                  data-testid="manage-skill-name-input" />
                <input
                  type="text"
                  [(ngModel)]="newDesc"
                  name="newSkillDesc"
                  placeholder="Optional description"
                  class="h-9 border border-slate-300 rounded-lg px-3 text-sm bg-white"
                  data-testid="manage-skill-desc-input" />
              </div>
              <div class="flex justify-end">
                <button
                  type="submit"
                  [disabled]="busy || !newName.trim()"
                  class="h-9 px-4 bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white rounded-lg text-xs font-semibold cursor-pointer"
                  data-testid="manage-skill-add-btn">
                  {{ busy ? 'Saving…' : '+ Add Skill' }}
                </button>
              </div>
            </form>

            <!-- Existing Company Skills -->
            <div class="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden" data-testid="manage-skills-list">
              @for (s of skills; track s.id) {
                <div class="p-3 bg-white" [attr.data-testid]="'manage-skill-row-' + s.id">
                  @if (editingId === s.id) {
                    <div class="space-y-2">
                      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          [(ngModel)]="editName"
                          [name]="'editSkillName_' + s.id"
                          maxlength="255"
                          class="h-9 border border-slate-300 rounded-lg px-2.5 text-sm bg-white"
                          data-testid="edit-skill-name-input" />
                        <input
                          type="text"
                          [(ngModel)]="editDesc"
                          [name]="'editSkillDesc_' + s.id"
                          placeholder="Optional description"
                          class="h-9 border border-slate-300 rounded-lg px-2.5 text-sm bg-white"
                          data-testid="edit-skill-desc-input" />
                      </div>
                      <div class="flex justify-end gap-2">
                        <button type="button" (click)="cancelEdit()" class="px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-medium cursor-pointer">Cancel</button>
                        <button type="button" (click)="saveEdit(s)" [disabled]="busy || !editName.trim()" class="px-3 py-1.5 bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white rounded-lg text-xs font-semibold cursor-pointer" data-testid="save-skill-edit-btn">Save</button>
                      </div>
                    </div>
                  } @else {
                    <div class="flex items-start justify-between gap-3">
                      <div class="min-w-0">
                        <div class="font-semibold text-sm text-slate-900">{{ s.name }}</div>
                        @if (s.description) {
                          <div class="text-xs text-slate-500 mt-0.5">{{ s.description }}</div>
                        }
                        <div class="text-[11px] text-slate-400 mt-1">
                          Assigned to {{ s.employees_count ?? 0 }} employee{{ (s.employees_count ?? 0) === 1 ? '' : 's' }}
                          · Required on {{ s.tasks_count ?? 0 }} task{{ (s.tasks_count ?? 0) === 1 ? '' : 's' }}
                        </div>
                      </div>
                      <div class="flex items-center gap-2 shrink-0">
                        <button type="button" (click)="startEdit(s)" class="text-xs font-semibold text-brand-600 hover:underline cursor-pointer" [attr.data-testid]="'edit-skill-btn-' + s.id">Rename</button>
                        @if (confirmDeleteId === s.id) {
                          <button type="button" (click)="confirmDelete(s)" [disabled]="busy" class="px-2 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded text-xs font-semibold cursor-pointer" [attr.data-testid]="'confirm-delete-skill-' + s.id">Confirm</button>
                          <button type="button" (click)="confirmDeleteId = null" class="text-xs text-slate-500 hover:underline cursor-pointer">Cancel</button>
                        } @else {
                          <button type="button" (click)="confirmDeleteId = s.id" class="text-xs font-semibold text-rose-600 hover:underline cursor-pointer" [attr.data-testid]="'delete-skill-btn-' + s.id">Delete</button>
                        }
                      </div>
                    </div>
                  }
                </div>
              } @empty {
                <div class="p-6 text-center text-sm text-slate-400">
                  No skills created yet. Add your first company skill above.
                </div>
              }
            </div>
          </div>

          <div class="p-4 border-t border-slate-100 bg-slate-50 flex justify-end">
            <button type="button" (click)="close()" class="px-4 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-lg text-sm font-medium cursor-pointer" data-testid="close-manage-skills">Done</button>
          </div>
        </div>
      </div>
    }
  `
})
export class ManageSkillsModalComponent {
  private api = inject(ApiService);

  @Input() open = false;
  @Input() skills: Skill[] = [];

  @Output() closed = new EventEmitter<void>();
  @Output() skillsChanged = new EventEmitter<void>();

  newName = '';
  newDesc = '';
  editingId: number | null = null;
  editName = '';
  editDesc = '';
  confirmDeleteId: number | null = null;
  busy = false;
  error = '';

  close(): void {
    if (this.busy) { return; }
    this.editingId = null;
    this.confirmDeleteId = null;
    this.error = '';
    this.closed.emit();
  }

  createSkill(): void {
    const name = this.newName.trim();
    if (!name || this.busy) { return; }
    this.busy = true;
    this.error = '';
    this.api.createSkill({ name, description: this.newDesc.trim() }).subscribe({
      next: () => {
        this.busy = false;
        this.newName = '';
        this.newDesc = '';
        this.skillsChanged.emit();
      },
      error: err => {
        this.busy = false;
        this.error = errorText(err, 'Failed to create skill.');
      }
    });
  }

  startEdit(s: Skill): void {
    this.editingId = s.id;
    this.editName = s.name;
    this.editDesc = s.description || '';
    this.confirmDeleteId = null;
    this.error = '';
  }

  cancelEdit(): void {
    this.editingId = null;
    this.error = '';
  }

  saveEdit(s: Skill): void {
    const name = this.editName.trim();
    if (!name || this.busy) { return; }
    this.busy = true;
    this.error = '';
    this.api.updateSkill(s.id, { name, description: this.editDesc.trim() }).subscribe({
      next: () => {
        this.busy = false;
        this.editingId = null;
        this.skillsChanged.emit();
      },
      error: err => {
        this.busy = false;
        this.error = errorText(err, 'Failed to update skill.');
      }
    });
  }

  confirmDelete(s: Skill): void {
    if (this.busy) { return; }
    this.busy = true;
    this.error = '';
    this.api.deleteSkill(s.id).subscribe({
      next: () => {
        this.busy = false;
        this.confirmDeleteId = null;
        this.skillsChanged.emit();
      },
      error: err => {
        this.busy = false;
        this.error = errorText(err, 'Failed to delete skill.');
      }
    });
  }
}
