import { Component, computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { roleLabel } from '../../core/models';
import { CompanyLeaveCardComponent } from '../shared/company-leave-card.component';

@Component({
  selector: 'app-account',
  standalone: true,
  imports: [CompanyLeaveCardComponent],
  template: `
    <div class="max-w-4xl mx-auto space-y-6">
      <!-- Page Header -->
      <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
        <div class="flex items-center gap-4">
          <img src="/user.png" alt="" class="w-12 h-12 rounded-full object-cover border border-slate-200 bg-slate-50" />
          <div>
            <h1 class="text-2xl font-bold text-slate-900">My Account</h1>
            <p class="text-sm text-slate-500 mt-0.5">Manage your profile details and company membership</p>
          </div>
        </div>
        @if (me()?.profile; as p) {
          <span class="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold"
                [class]="p.role === 'ceo' ? 'bg-purple-100 text-purple-800' : p.role === 'manager' ? 'bg-blue-100 text-blue-800' : 'bg-brand-100 text-brand-800'">
            {{ roleText() }}
          </span>
        }
      </div>

      @if (me(); as m) {
        <!-- Profile & Organization Card -->
        <div class="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div class="px-6 py-4 bg-slate-50 border-b border-slate-200">
            <h2 class="text-base font-bold text-slate-900">Profile &amp; Organization</h2>
            <p class="text-xs text-slate-500 mt-0.5">Personal and role details tied to your ShiftWise account</p>
          </div>

          <div class="p-6">
            <dl class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div class="p-4 rounded-lg border border-slate-100 bg-slate-50/50">
                <dt class="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1">Name</dt>
                <dd class="text-sm font-semibold text-slate-900">{{ m.first_name }} {{ m.last_name }}</dd>
              </div>

              <div class="p-4 rounded-lg border border-slate-100 bg-slate-50/50">
                <dt class="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1">Email</dt>
                <dd class="text-sm font-medium text-slate-800 break-all">{{ m.email }}</dd>
              </div>

              @if (m.profile; as p) {
                <div class="p-4 rounded-lg border border-slate-100 bg-slate-50/50">
                  <dt class="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1">Company</dt>
                  <dd class="text-sm font-semibold text-slate-900" data-testid="company">{{ p.company.name }}</dd>
                </div>

                <div class="p-4 rounded-lg border border-slate-100 bg-slate-50/50">
                  <dt class="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1">Role</dt>
                  <dd>
                    <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold"
                          [class]="p.role === 'ceo' ? 'bg-purple-100 text-purple-800' : p.role === 'manager' ? 'bg-blue-100 text-blue-800' : 'bg-brand-100 text-brand-800'"
                          data-testid="role">
                      {{ roleText() }}
                    </span>
                  </dd>
                </div>

                <div class="p-4 rounded-lg border border-slate-100 bg-slate-50/50">
                  <dt class="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1">Department</dt>
                  <dd>
                    <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-800">
                      {{ p.department.name }}
                    </span>
                  </dd>
                </div>

                @if (p.role === 'manager') {
                  <div class="p-4 rounded-lg border border-slate-100 bg-slate-50/50">
                    <dt class="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1">You manage</dt>
                    <dd class="text-sm font-medium text-slate-800">{{ managed() }}</dd>
                  </div>
                }
              }
            </dl>

            @if (!m.profile) {
              <div class="mt-5 p-4 rounded-lg bg-brand-50 border border-brand-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p class="text-sm text-slate-700">
                  @if (m.pending_join_request; as req) {
                    Pending placement at <strong>{{ req.company_name }}</strong>.
                    <a href="/join-company" class="text-brand-700 font-semibold underline hover:text-brand-800" (click)="goJoin($event)">View request status</a>.
                  } @else {
                    You are not in a company.
                    <a href="/join-company" class="text-brand-700 font-semibold underline hover:text-brand-800" (click)="goJoin($event)">Join one with a code</a>.
                  }
                </p>
              </div>
            }
          </div>
        </div>

        @if (m.profile) {
          <!-- Leave / Delete Company Card -->
          <app-company-leave-card />
        }
      }
    </div>`
})
export class AccountComponent {
  private auth = inject(AuthService);
  private router = inject(Router);

  me = this.auth.me;
  roleText = computed(() => roleLabel(this.me()?.profile?.role));
  managed = computed(() => (this.me()?.profile?.managed_departments ?? []).map(d => d.name).join(', ') || 'No departments yet');

  goJoin(event: Event): void {
    event.preventDefault();
    this.router.navigate(['/join-company']);
  }
}
