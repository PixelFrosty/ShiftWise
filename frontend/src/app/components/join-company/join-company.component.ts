import { Component, computed, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { errorText } from '../../core/models';

@Component({
  selector: 'app-join-company',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="max-w-[440px] mx-auto my-12 px-4">
      <div class="bg-white p-8 rounded-xl border border-slate-200 shadow-sm">
        @if (pending(); as req) {
          <div class="text-center space-y-4" data-testid="pending-join-card">
            <div class="w-12 h-12 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center mx-auto text-xl font-bold">
              &#8987;
            </div>
            <div>
              <h2 class="text-2xl font-bold text-slate-900 mb-1">Awaiting Placement</h2>
              <p class="text-sm text-slate-600">
                Your request to join <strong class="text-slate-900">{{ req.company_name }}</strong> was submitted
                @if (req.code_value) { using code <span class="font-mono font-semibold">{{ req.code_value }}</span> }.
              </p>
              <p class="text-xs text-slate-500 mt-2">
                A manager or General Manager needs to approve your request and assign you to a department before you can access the workspace.
              </p>
            </div>
            @if (error) {
              <div class="p-2.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-md text-sm font-medium">{{ error }}</div>
            }
            @if (statusNote) {
              <div class="p-2.5 bg-slate-100 border border-slate-200 text-slate-700 rounded-md text-xs font-medium">{{ statusNote }}</div>
            }
            <div class="flex flex-col gap-2 pt-2">
              <button type="button" (click)="refreshStatus()" [disabled]="busy"
                      class="w-full h-11 bg-brand-600 hover:bg-brand-700 disabled:opacity-60 text-white font-semibold rounded-md shadow-sm transition cursor-pointer">
                {{ busy ? 'Checking…' : 'Check Approval Status' }}
              </button>
              <button type="button" (click)="withdraw(req.id)" [disabled]="busy"
                      class="w-full h-10 border border-rose-200 text-rose-700 hover:bg-rose-50 text-sm font-semibold rounded-md transition cursor-pointer">
                Withdraw Request
              </button>
            </div>
          </div>
        } @else {
          <h2 class="text-2xl font-bold text-slate-900 mb-1 text-center">Join a company</h2>
          <p class="text-sm text-slate-500 text-center mb-5">
            Your account isn't part of a company right now. Enter your company's invite code to request access.
          </p>
          @if (error) {
            <div class="p-2.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-md text-sm font-medium text-center mb-4" data-testid="join-error">{{ error }}</div>
          }
          <form class="space-y-4" (ngSubmit)="submit()">
            <div>
              <label for="code" class="block text-sm font-bold text-slate-700 mb-1.5">Invite Code</label>
              <input id="code" name="code" type="text" autocomplete="off" placeholder="XXXX-XXXX" maxlength="20" [(ngModel)]="code" (ngModelChange)="error = ''"
                     class="w-full h-10 bg-slate-50 border border-slate-300 rounded-md px-3 text-sm uppercase tracking-widest outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-500/20" />
            </div>
            <button type="submit" [disabled]="busy" class="w-full h-11 bg-brand-600 hover:bg-brand-700 disabled:opacity-60 text-white font-semibold rounded-md shadow-sm transition cursor-pointer">
              {{ busy ? 'Sending request…' : 'Join company' }}
            </button>
          </form>

          <div class="relative my-6">
            <div class="absolute inset-0 flex items-center">
              <div class="w-full border-t border-slate-200"></div>
            </div>
            <div class="relative flex justify-center text-xs uppercase">
              <span class="bg-white px-2 text-slate-500 font-semibold">Or create a company</span>
            </div>
          </div>

          <form class="space-y-4" (ngSubmit)="submitCreate()">
            <div>
              <label for="newCompanyName" class="block text-sm font-bold text-slate-700 mb-1.5">Company Name</label>
              <input id="newCompanyName" name="newCompanyName" type="text" placeholder="e.g. Acme Corporation" maxlength="255" [(ngModel)]="newCompanyName" (ngModelChange)="createError = ''"
                     class="w-full h-10 bg-slate-50 border border-slate-300 rounded-md px-3 text-sm outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-500/20" />
            </div>
            @if (createError) {
              <div class="p-2.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-md text-xs font-medium">{{ createError }}</div>
            }
            <button type="submit" [disabled]="createBusy" class="w-full h-11 bg-slate-800 hover:bg-slate-900 disabled:opacity-60 text-white font-semibold rounded-md shadow-sm transition cursor-pointer">
              {{ createBusy ? 'Creating company…' : 'Create company' }}
            </button>
          </form>
        }
      </div>
    </div>`
})
export class JoinCompanyComponent {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private router = inject(Router);

  pending = computed(() => this.auth.me()?.pending_join_request ?? null);

  code = '';
  error = '';
  statusNote = '';
  busy = false;

  newCompanyName = '';
  createError = '';
  createBusy = false;

  submit(): void {
    if (this.busy) { return; }
    if (!this.code.trim()) { this.error = 'Enter an invite code.'; return; }
    this.busy = true;
    this.error = '';
    this.statusNote = '';
    this.api.joinCompany(this.code.trim()).subscribe({
      next: me => {
        this.busy = false;
        this.auth.me.set(me);
        if (me.profile) {
          this.router.navigate(['/home']);
        }
      },
      error: err => { this.busy = false; this.error = errorText(err); }
    });
  }

  refreshStatus(): void {
    if (this.busy) { return; }
    this.busy = true;
    this.error = '';
    this.statusNote = '';
    this.auth.loadMe().subscribe({
      next: me => {
        this.busy = false;
        if (me.profile) {
          this.router.navigate(['/home']);
        } else if (!me.pending_join_request) {
          this.statusNote = 'Your request is no longer pending. You can enter a new invite code below.';
        } else {
          this.statusNote = 'Still awaiting manager approval and department assignment.';
        }
      },
      error: err => { this.busy = false; this.error = errorText(err); }
    });
  }

  withdraw(id: number): void {
    if (this.busy) { return; }
    this.busy = true;
    this.error = '';
    this.api.withdrawJoinRequest(id).subscribe({
      next: () => {
        this.auth.loadMe().subscribe({
          next: () => { this.busy = false; this.code = ''; },
          error: () => { this.busy = false; }
        });
      },
      error: err => { this.busy = false; this.error = errorText(err); }
    });
  }

  submitCreate(): void {
    if (this.createBusy) { return; }
    if (!this.newCompanyName.trim()) { this.createError = 'Enter a company name.'; return; }
    this.createBusy = true;
    this.api.createCompany(this.newCompanyName.trim()).subscribe({
      next: me => { this.createBusy = false; this.auth.me.set(me); this.router.navigate(['/home']); },
      error: err => { this.createBusy = false; this.createError = errorText(err); }
    });
  }
}
