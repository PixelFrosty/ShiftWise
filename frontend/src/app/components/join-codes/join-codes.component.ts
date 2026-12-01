import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService, JoinCode } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { errorText } from '../../core/models';

@Component({
  selector: 'app-join-codes',
  standalone: true,
  imports: [FormsModule, RouterLink],
  template: `
    <div class="max-w-4xl mx-auto">
      <div class="flex flex-wrap items-center justify-between gap-3 mb-1">
        <h1 class="text-2xl font-bold text-slate-900">Invite Codes</h1>
        <a routerLink="/employees" class="px-4 py-2 border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg text-sm font-medium transition no-underline">
          View Employees &amp; Pending Requests
        </a>
      </div>
      <p class="text-sm text-slate-500 mb-4">
        Share your reusable company invite code with new hires. When they redeem it, they appear in your pending requests on the Employees page for department assignment.
      </p>

      <div class="bg-white rounded-xl border border-slate-200 shadow-sm p-4 mb-5">
        <div class="flex flex-wrap items-end gap-3">
          @if (isCeo()) {
            <div>
              <label for="role" class="block text-xs font-bold text-slate-600 mb-1">Invite code for</label>
              <select id="role" [(ngModel)]="role" name="role" class="h-10 border border-slate-300 rounded-md px-3 text-sm bg-white">
                <option value="employee">Employee</option>
                <option value="manager">Manager</option>
              </select>
            </div>
          }
          <button type="button" (click)="ensure()" class="h-10 px-4 bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold rounded-md cursor-pointer" data-testid="make-code">
            Show / Generate Code
          </button>
        </div>
        @if (error()) { <div class="mt-3 p-2.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-md text-sm">{{ error() }}</div> }
        @if (fresh(); as f) {
          <div class="mt-3 p-3 bg-brand-50 border border-brand-200 rounded-md flex flex-wrap items-center gap-3">
            <span class="text-sm text-brand-900">Active {{ f.role }} code:</span>
            <code class="text-lg font-bold tracking-widest text-brand-900" data-testid="new-code">{{ f.code }}</code>
            <span class="text-xs font-medium px-2 py-0.5 rounded-full bg-white text-brand-800 border border-brand-200">
              Used by {{ f.uses_count }} {{ f.uses_count === 1 ? 'user' : 'users' }}
            </span>
            <button type="button" (click)="copy(f.code)" class="text-xs px-2.5 py-1 rounded border border-brand-300 hover:bg-brand-100 cursor-pointer">{{ copiedId() === f.id ? 'Copied' : 'Copy' }}</button>
          </div>
        }
      </div>

      <div class="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
        <table class="w-full text-sm">
          <thead class="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th class="px-4 py-2">Code</th>
              <th class="px-4 py-2">Role</th>
              <th class="px-4 py-2">Usage</th>
              <th class="px-4 py-2">Status</th>
              <th class="px-4 py-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            @for (c of codes(); track c.id) {
              <tr class="border-t border-slate-100" data-testid="code-row">
                <td class="px-4 py-2.5 font-mono font-semibold tracking-wider text-slate-900">{{ c.code }}</td>
                <td class="px-4 py-2.5 capitalize">{{ c.role }}</td>
                <td class="px-4 py-2.5 text-slate-600">Used by {{ c.uses_count }} {{ c.uses_count === 1 ? 'user' : 'users' }}</td>
                <td class="px-4 py-2.5">
                  @if (c.is_active) {
                    <span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800">Active</span>
                  } @else {
                    <span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-600">Inactive</span>
                  }
                </td>
                <td class="px-4 py-2.5 text-right whitespace-nowrap space-x-3">
                  @if (c.is_active) {
                    <button type="button" (click)="copy(c.code, c.id)" class="text-xs font-medium text-slate-700 hover:underline cursor-pointer">{{ copiedId() === c.id ? 'Copied' : 'Copy' }}</button>
                    <button type="button" (click)="regenerate(c)" class="text-xs font-medium text-brand-600 hover:underline cursor-pointer">Regenerate</button>
                    <button type="button" (click)="revoke(c)" class="text-xs font-medium text-rose-600 hover:underline cursor-pointer">Revoke</button>
                  }
                </td>
              </tr>
            } @empty {
              <tr><td colspan="5" class="px-4 py-6 text-center text-slate-500">No invite codes yet. Click "Show / Generate Code" above.</td></tr>
            }
          </tbody>
        </table>
      </div>
    </div>`
})
export class JoinCodesComponent {
  private api = inject(ApiService);
  private auth = inject(AuthService);

  isCeo = computed(() => this.auth.role === 'ceo');
  codes = signal<JoinCode[]>([]);
  fresh = signal<JoinCode | null>(null);
  error = signal('');
  copiedId = signal<number | null>(null);

  role: 'employee' | 'manager' = 'employee';

  constructor() {
    this.reload();
  }

  reload(): void {
    this.api.codes().subscribe({
      next: list => this.codes.set(list),
      error: err => this.error.set(errorText(err))
    });
  }

  ensure(): void {
    this.error.set('');
    this.api.ensureCode(this.role).subscribe({
      next: code => { this.fresh.set(code); this.copiedId.set(null); this.reload(); },
      error: err => this.error.set(errorText(err))
    });
  }

  regenerate(c: JoinCode): void {
    this.error.set('');
    this.api.regenerateCode(c.id).subscribe({
      next: code => { this.fresh.set(code); this.copiedId.set(null); this.reload(); },
      error: err => this.error.set(errorText(err))
    });
  }

  revoke(c: JoinCode): void {
    this.api.revokeCode(c.id).subscribe({
      next: () => { if (this.fresh()?.id === c.id) { this.fresh.set(null); } this.reload(); },
      error: err => this.error.set(errorText(err))
    });
  }

  copy(code: string, id?: number): void {
    try {
      navigator.clipboard.writeText(code).then(() => this.copiedId.set(id ?? this.fresh()?.id ?? null), () => undefined);
    } catch { /* clipboard unavailable */ }
  }
}
