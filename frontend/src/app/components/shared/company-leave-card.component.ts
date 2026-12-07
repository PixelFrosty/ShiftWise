import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { errorText } from '../../core/models';

@Component({
  selector: 'app-company-leave-card',
  standalone: true,
  imports: [FormsModule],
  template: `
    @if (profile(); as p) {
      <div class="bg-white rounded-xl border-2 border-rose-200 shadow-sm p-6" data-testid="company-danger-zone">
        <div class="flex flex-wrap items-start justify-between gap-3 mb-3">
          <div>
            <h3 class="text-lg font-bold text-slate-900">
              {{ isOwner() ? 'Delete Company' : 'Leave Company' }}
            </h3>
            <p class="text-sm text-slate-600 mt-1">
              @if (isOwner()) {
                As the owner of <strong class="font-bold text-slate-900">{{ p.company.name }}</strong>, leaving will permanently delete the entire company.
              } @else {
                You will lose access to <strong class="font-bold text-slate-900">{{ p.company.name }}</strong> schedules, tasks, and assignments. Your user account will stay active.
              }
            </p>
          </div>
        </div>

        <div class="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 text-xs mb-4 flex gap-2.5 items-start" data-testid="irreversible-disclaimer">
          <span class="font-extrabold text-rose-600 text-sm leading-none mt-0.5">&#9888;</span>
          <div>
            <p class="font-extrabold uppercase tracking-wide text-rose-800">Warning: This action cannot be undone</p>
            <p class="text-rose-800 mt-0.5 leading-relaxed">
              @if (isOwner()) {
                Deleting <strong>{{ p.company.name }}</strong> permanently erases all departments, employee profiles, projects, tasks, operating hours, schedules, and invite codes.
              } @else {
                Once you leave <strong>{{ p.company.name }}</strong>, your employee profile, availability, and shift assignments for this company are permanently removed and you will need a new invite code to rejoin.
              }
            </p>
          </div>
        </div>

        <button
          type="button"
          (click)="openModal()"
          class="px-4 py-2 border border-rose-300 text-rose-700 hover:bg-rose-50 text-sm font-semibold rounded-lg cursor-pointer transition"
          data-testid="leave">
          {{ isOwner() ? 'Delete ' + p.company.name : 'Leave ' + p.company.name }}
        </button>
      </div>

      @if (modalOpen()) {
        <div
          class="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          (click)="closeModal()"
          (keydown.escape)="closeModal()">
          <div
            class="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full p-6 space-y-4 text-left"
            (click)="$event.stopPropagation()"
            role="alertdialog"
            aria-label="Confirm leave or delete company"
            data-testid="company-leave-modal">

            <div class="flex items-start justify-between gap-3">
              <div>
                <span class="inline-block px-2 py-0.5 rounded bg-rose-100 text-rose-800 text-[11px] font-bold uppercase tracking-wider mb-1">
                  Step {{ step() }} of {{ totalSteps() }}
                </span>
                <h2 class="text-xl font-bold text-slate-900">
                  {{ isOwner() ? 'Delete Company' : 'Leave Company' }}
                </h2>
              </div>
              <button type="button" (click)="closeModal()" class="text-2xl leading-none text-slate-400 hover:text-slate-700 cursor-pointer" aria-label="Close">&times;</button>
            </div>

            <!-- Big Irreversible Disclaimer -->
            <div class="p-3.5 rounded-xl bg-rose-50 border-2 border-rose-300 text-rose-900 text-xs space-y-1">
              <div class="font-extrabold text-sm text-rose-700 uppercase tracking-wide flex items-center gap-1.5">
                <span>&#9888;</span> This cannot be undone
              </div>
              <p class="leading-relaxed text-rose-800">
                @if (isOwner()) {
                  You are about to <strong>permanently delete {{ p.company.name }}</strong> and all associated company data for every member. There is no way to recover it.
                } @else {
                  You are about to permanently remove your employee profile from <strong>{{ p.company.name }}</strong>. Your shifts and company access cannot be recovered.
                }
              </p>
            </div>

            @if (error()) {
              <div class="p-3 rounded-lg bg-rose-100 border border-rose-300 text-rose-900 text-sm font-medium" data-testid="leave-error">
                {{ error() }}
              </div>
            }

            @if (step() === 1) {
              <div class="space-y-4">
                <p class="text-sm font-medium text-slate-800">
                  @if (isOwner()) {
                    Are you sure you want to delete <strong class="font-bold text-slate-900">{{ p.company.name }}</strong>?
                  } @else {
                    Are you sure you want to leave <strong class="font-bold text-slate-900">{{ p.company.name }}</strong>?
                  }
                </p>
                <div class="flex justify-end gap-2.5 pt-2">
                  <button type="button" (click)="closeModal()" class="px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium cursor-pointer">
                    Cancel
                  </button>
                  <button type="button" (click)="goToStep2()" class="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold cursor-pointer" data-testid="leave-step1-next">
                    Yes, I'm sure
                  </button>
                </div>
              </div>
            }

            @if (step() === 2) {
              <form (ngSubmit)="onStep2Submit()" class="space-y-4">
                <div>
                  <label for="confirmCompanyName" class="block text-sm text-slate-700 mb-2">
                    To confirm, type <strong class="font-bold text-slate-900 select-all" data-testid="bold-company-name">{{ p.company.name }}</strong> below:
                  </label>
                  <input
                    id="confirmCompanyName"
                    type="text"
                    [(ngModel)]="typedName"
                    name="confirmCompanyName"
                    autocomplete="off"
                    [placeholder]="p.company.name"
                    class="w-full h-10 border border-slate-300 rounded-lg px-3 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
                    data-testid="confirm-company-name" />
                </div>
                <div class="flex justify-between gap-2 pt-2">
                  <button type="button" (click)="step.set(1); error.set('')" [disabled]="busy()" class="px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium cursor-pointer">
                    Back
                  </button>
                  <div class="flex gap-2">
                    <button type="button" (click)="closeModal()" [disabled]="busy()" class="px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium cursor-pointer">
                      Cancel
                    </button>
                    <button
                      type="submit"
                      [disabled]="busy() || !nameMatches()"
                      class="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
                      data-testid="leave-step2-submit">
                      @if (isOwner()) {
                        Next: Password &rarr;
                      } @else {
                        {{ busy() ? 'Leaving…' : 'Confirm Leave' }}
                      }
                    </button>
                  </div>
                </div>
              </form>
            }

            @if (step() === 3 && isOwner()) {
              <form (ngSubmit)="submitAction()" class="space-y-4">
                <div>
                  <label for="confirmDeletePassword" class="block text-sm text-slate-700 mb-2">
                    Enter your account password to permanently delete <strong class="font-bold text-slate-900">{{ p.company.name }}</strong>:
                  </label>
                  <input
                    id="confirmDeletePassword"
                    type="password"
                    [(ngModel)]="password"
                    name="confirmDeletePassword"
                    autocomplete="current-password"
                    placeholder="Enter your password"
                    class="w-full h-10 border border-slate-300 rounded-lg px-3 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500"
                    data-testid="confirm-delete-password" />
                </div>
                <div class="flex justify-between gap-2 pt-2">
                  <button type="button" (click)="step.set(2); error.set('')" [disabled]="busy()" class="px-3 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium cursor-pointer">
                    Back
                  </button>
                  <div class="flex gap-2">
                    <button type="button" (click)="closeModal()" [disabled]="busy()" class="px-4 py-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 text-sm font-medium cursor-pointer">
                      Cancel
                    </button>
                    <button
                      type="submit"
                      [disabled]="busy() || !password"
                      class="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
                      data-testid="confirm-delete-company-btn">
                      {{ busy() ? 'Deleting…' : 'Delete Company Permanently' }}
                    </button>
                  </div>
                </div>
              </form>
            }
          </div>
        </div>
      }
    }
  `
})
export class CompanyLeaveCardComponent {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private router = inject(Router);

  profile = computed(() => this.auth.me()?.profile ?? null);
  isOwner = computed(() => {
    const p = this.profile();
    if (!p) { return false; }
    return p.company?.is_owner ?? (p.role === 'ceo');
  });
  totalSteps = computed(() => (this.isOwner() ? 3 : 2));

  modalOpen = signal(false);
  step = signal<1 | 2 | 3>(1);
  typedName = '';
  password = '';
  busy = signal(false);
  error = signal('');

  openModal(): void {
    this.step.set(1);
    this.typedName = '';
    this.password = '';
    this.error.set('');
    this.modalOpen.set(true);
  }

  closeModal(): void {
    if (this.busy()) { return; }
    this.modalOpen.set(false);
    this.error.set('');
  }

  nameMatches(): boolean {
    const target = (this.profile()?.company?.name || '').trim();
    return !!target && this.typedName.trim() === target;
  }

  goToStep2(): void {
    this.error.set('');
    this.typedName = '';
    this.step.set(2);
  }

  onStep2Submit(): void {
    if (!this.nameMatches()) {
      this.error.set(`Please type "${this.profile()?.company?.name}" exactly to continue.`);
      return;
    }
    this.error.set('');
    if (this.isOwner()) {
      this.password = '';
      this.step.set(3);
    } else {
      this.submitAction();
    }
  }

  submitAction(): void {
    if (this.busy() || !this.nameMatches()) { return; }
    if (this.isOwner() && !this.password) {
      this.error.set('Please enter your password.');
      return;
    }

    this.busy.set(true);
    this.error.set('');
    const payload = this.isOwner()
      ? { company_name: this.typedName.trim(), password: this.password }
      : { company_name: this.typedName.trim() };

    this.api.leaveCompany(payload).subscribe({
      next: me => {
        this.busy.set(false);
        this.modalOpen.set(false);
        this.auth.me.set(me);
        this.router.navigate(['/join-company']);
      },
      error: err => {
        this.busy.set(false);
        this.error.set(errorText(err));
      }
    });
  }
}
