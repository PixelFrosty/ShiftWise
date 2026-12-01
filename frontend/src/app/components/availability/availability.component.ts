import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { catchError, of } from 'rxjs';
import { ApiService, Slot } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import {
  ClampedSlotInfo,
  CompanyDayHours,
  clampSlotToDay,
  errorText,
  normalizeCompanyHours,
} from '../../core/models';

@Component({
  selector: 'app-availability',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="max-w-3xl mx-auto">
      <h1 class="text-2xl font-bold text-slate-900">My Availability</h1>
      <p class="text-sm text-slate-500 mb-4">
        Set your weekly availability freely. Days you haven't changed count as available during company operating hours.
        Any availability on closed days or outside a day's company hours is kept saved and dynamically clamped during scheduling.
      </p>

      <form class="bg-white rounded-xl border border-slate-200 shadow-sm p-4 mb-5" (ngSubmit)="add()">
        <div class="flex flex-wrap items-end gap-3">
          <div>
            <label for="day" class="block text-xs font-bold text-slate-600 mb-1">Day</label>
            <select id="day" name="day" [(ngModel)]="day" class="h-10 border border-slate-300 rounded-md px-2 text-sm bg-white">
              @for (d of days; track $index) { <option [ngValue]="$index">{{ d }}</option> }
            </select>
          </div>
          <div>
            <label for="from" class="block text-xs font-bold text-slate-600 mb-1">From</label>
            <input id="from" name="from" type="time" [(ngModel)]="from" class="h-10 border border-slate-300 rounded-md px-2 text-sm" />
          </div>
          <div>
            <label for="to" class="block text-xs font-bold text-slate-600 mb-1">To</label>
            <input id="to" name="to" type="time" [(ngModel)]="to" class="h-10 border border-slate-300 rounded-md px-2 text-sm" />
          </div>
          <button type="submit" class="h-10 px-4 bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold rounded-md cursor-pointer" data-testid="add-slot">Add</button>
        </div>
        @if (selectedDayCompanyNote()) {
          <div class="mt-2.5 text-xs text-slate-500" data-testid="selected-day-company-hours">
            {{ selectedDayCompanyNote() }}
          </div>
        }
        @if (error()) { <div class="mt-3 p-2.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-md text-sm" data-testid="slot-error">{{ error() }}</div> }
      </form>

      <div class="bg-white rounded-xl border border-slate-200 shadow-sm divide-y divide-slate-100">
        @for (d of days; track $index) {
          @let ch = companyHours()[$index];
          <div class="flex flex-wrap items-start gap-4 px-4 py-3" [attr.data-testid]="'avail-day-' + $index">
            <div class="w-36 pt-0.5">
              <div class="text-sm font-semibold text-slate-700">{{ d }}</div>
              <div class="text-[11px] font-medium" [class]="ch.is_closed ? 'text-slate-400' : 'text-slate-500'" [attr.data-testid]="'company-day-hours-' + $index">
                @if (ch.is_closed) {
                  Company: Closed
                } @else {
                  Company: {{ ch.open_time?.slice(0, 5) }} – {{ ch.close_time?.slice(0, 5) }}
                }
              </div>
            </div>
            <label class="flex items-center gap-1.5 text-xs text-slate-600 pt-1.5 w-32 cursor-pointer">
              <input type="checkbox" [checked]="isOff($index)" (change)="toggleOff($index)" [attr.data-testid]="'off-' + $index" /> Not available
            </label>
            <div class="flex-1 flex flex-col gap-1.5 min-w-[200px]">
              @if (isOff($index)) {
                <span class="text-sm text-slate-400 pt-1" data-testid="day-off">Not available all day</span>
              } @else {
                <div class="flex flex-wrap gap-2">
                  @for (s of byDay()[$index]; track s.id) {
                    @let clamp = slotClampInfo(s, ch);
                    <span class="inline-flex items-center gap-2 px-2.5 py-1 rounded-full border text-sm"
                          [class]="clamp.status === 'closed' || clamp.status === 'outside'
                            ? 'bg-amber-50 border-amber-200 text-amber-900'
                            : 'bg-brand-50 border-brand-200 text-brand-900'"
                          data-testid="slot">
                      <span>{{ s.start_time.slice(0, 5) }} – {{ s.end_time.slice(0, 5) }}</span>
                      @if (clamp.status === 'clamped') {
                        <span class="text-[11px] font-medium text-brand-700" data-testid="slot-clamped">
                          (effective {{ clamp.effectiveStart }}–{{ clamp.effectiveEnd }})
                        </span>
                      } @else if (clamp.status === 'closed') {
                        <span class="text-[11px] font-medium text-amber-700" data-testid="slot-ignored">
                          (company closed · ignored)
                        </span>
                      } @else if (clamp.status === 'outside') {
                        <span class="text-[11px] font-medium text-amber-700" data-testid="slot-ignored">
                          (outside company hours · ignored)
                        </span>
                      }
                      <button type="button" (click)="remove(s)" class="text-brand-700 hover:text-rose-600 cursor-pointer" [attr.aria-label]="'Remove ' + d + ' slot'">&times;</button>
                    </span>
                  } @empty {
                    @if (ch.is_closed) {
                      <span class="text-sm text-slate-400 pt-1" data-testid="day-closed-default">
                        Company closed (no open hours)
                      </span>
                    } @else {
                      <span class="text-sm text-brand-700 pt-1" data-testid="day-open">
                        Available all open hours ({{ ch.open_time?.slice(0, 5) }} – {{ ch.close_time?.slice(0, 5) }})
                      </span>
                    }
                  }
                </div>
              }
            </div>
          </div>
        }
      </div>
    </div>`
})
export class AvailabilityComponent {
  private api = inject(ApiService);
  private auth = inject(AuthService);

  readonly days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  slots = signal<Slot[]>([]);
  error = signal('');
  day = 0;
  from = '09:00';
  to = '17:00';

  companyHours = computed<CompanyDayHours[]>(() => normalizeCompanyHours(this.auth.me()?.profile?.company));

  /** Only my own slots (managers' lists would otherwise include their team's). */
  byDay = computed(() => {
    const mine = this.auth.me()?.profile?.id;
    const out: Slot[][] = this.days.map(() => []);
    for (const s of this.slots()) { if (s.employee === mine) { out[s.day_of_week].push(s); } }
    return out;
  });

  off = signal<number[]>([]);

  constructor() {
    this.auth.loadMe().pipe(catchError(() => of(null))).subscribe();
    this.reload();
    this.api.unavailableDays().pipe(catchError(() => of({ employee: 0, unavailable_days: [] }))).subscribe(r => {
      this.off.set(r.unavailable_days || []);
    });
  }

  selectedDayCompanyNote(): string {
    const ch = this.companyHours()[Number(this.day)];
    if (!ch) { return ''; }
    if (ch.is_closed) {
      return `${ch.day_name} is currently marked Closed in company hours — slots saved here are kept, and clamped/ignored until the day opens.`;
    }
    return `${ch.day_name} company hours: ${ch.open_time?.slice(0, 5)} – ${ch.close_time?.slice(0, 5)}. Any hours outside this window are automatically clamped during scheduling.`;
  }

  slotClampInfo(slot: Slot, ch: CompanyDayHours): ClampedSlotInfo {
    return clampSlotToDay(slot.start_time, slot.end_time, ch);
  }

  reload(): void { this.api.availability().subscribe(list => this.slots.set(list)); }

  isOff(day: number): boolean { return this.off().includes(day); }

  toggleOff(day: number): void {
    const next = this.isOff(day) ? this.off().filter(d => d !== day) : [...this.off(), day].sort();
    this.error.set('');
    this.api.setUnavailableDays(next).subscribe({
      next: r => this.off.set(r.unavailable_days),
      error: err => this.error.set(errorText(err))
    });
  }

  add(): void {
    const me = this.auth.me()?.profile;
    if (!me) { return; }
    if (this.isOff(Number(this.day))) { this.error.set(`${this.days[Number(this.day)]} is marked "Not available". Untick it first to add hours.`); return; }
    if (!this.from || !this.to) { this.error.set('Choose a start and end time.'); return; }
    this.error.set('');
    this.api.addSlot({ employee: me.id, day_of_week: Number(this.day), start_time: this.from, end_time: this.to }).subscribe({
      next: () => this.reload(),
      error: err => this.error.set(errorText(err))
    });
  }

  remove(s: Slot): void {
    this.api.removeSlot(s.id).subscribe({ next: () => this.reload(), error: err => this.error.set(errorText(err)) });
  }
}
