import { Component, EventEmitter, Input, OnInit, Output, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService, Employee as ApiEmployee, JoinCode, JoinRequestItem, Shift, Skill } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { Role, errorText } from '../../core/models';
import { ManageSkillsModalComponent } from '../shared/manage-skills-modal.component';
import { SkillSelectorComponent } from '../shared/skill-selector.component';

export interface Department {
  id: number;
  name: string;
}

export interface Employee {
  id: number;
  name: string;
  email: string | null;
  position: string;
  department: Department;
  role: 'ceo' | 'manager' | 'employee';
  productivityScore: number | null;
  payRate: number | null;
  skills: number[];
  skillsNames: string[];
}

export interface EditEmployeeForm {
  id: number;
  name: string;
  email: string;
  position: string;
  departmentId: number;
  role: 'ceo' | 'manager' | 'employee';
  productivityScore: number | null;
  payRate: number | null;
  skillIds: number[];
}

export interface AddEmployeeForm {
  name: string;
  email: string;
  position: string;
  departmentId: number;
  role: 'ceo' | 'manager' | 'employee';
  productivityScore: number | null;
  payRate: number | null;
  skillIds: number[];
}

export interface PendingPlacementForm {
  departmentId: number;
  role: 'employee' | 'manager';
  position: string;
  payRate: number | null;
}

@Component({
  selector: 'app-employee-directory',
  standalone: true,
  imports: [FormsModule, RouterLink, SkillSelectorComponent, ManageSkillsModalComponent],
  templateUrl: './employee-directory.component.html',
  styleUrl: './employee-directory.component.scss'
})
export class EmployeeDirectoryComponent implements OnInit {
  private api = inject(ApiService);
  private auth = inject(AuthService);

  @Input() currentShift: Shift | null = null;
  @Input() modalOnly = false;
  @Output() employeeAdded = new EventEmitter<any>();

  departments: Department[] = [];
  employees: Employee[] = [];
  skills: Skill[] = [];
  isManageSkillsOpen = false;

  searchQuery = '';
  selectedDeptId = '';

  isLoading = true;
  errorMessage = '';

  // Delete modal state
  employeeToDelete: Employee | null = null;
  isDeleting = false;

  // Edit modal state
  editingEmployee: EditEmployeeForm | null = null;
  isSavingEdit = false;

  // Add modal state (used by modalOnly scheduler shortcut)
  isAddModalOpen = false;
  isAdding = false;
  newEmployee: AddEmployeeForm = this.getInitialAddForm();

  // Invite code modal state
  isInviteModalOpen = false;
  inviteRole: 'employee' | 'manager' = 'employee';
  inviteCodes: JoinCode[] = [];
  isInviteLoading = false;
  inviteError = '';
  copiedCodeId: number | null = null;
  confirmRegenerateId: number | null = null;

  // Pending join requests state
  pendingRequests: JoinRequestItem[] = [];
  placementForms: Record<number, PendingPlacementForm> = {};
  resolvingRequestId: number | null = null;

  get isCeo(): boolean {
    return this.auth.role === 'ceo';
  }

  get activeInviteCode(): JoinCode | null {
    return this.inviteCodes.find(c => c.is_active && c.role === this.inviteRole) ?? null;
  }

  get inactiveInviteCodes(): JoinCode[] {
    return this.inviteCodes.filter(c => !c.is_active);
  }

  ngOnInit(): void {
    this.api.departments().subscribe({
      next: list => {
        this.departments = (list || []).map(d => ({ id: d.id, name: d.name }));
        if (!this.newEmployee.departmentId && this.departments.length) {
          this.newEmployee.departmentId = this.departments[0].id;
        }
        this.seedPlacementDefaults();
      },
      error: err => {
        this.errorMessage = errorText(err, 'Failed to load departments.');
      }
    });

    this.loadEmployees();
    this.loadSkills();
    if (!this.modalOnly) {
      this.loadPendingRequests();
    }
  }

  loadSkills(): void {
    this.api.skills().subscribe({
      next: list => { this.skills = list || []; },
      error: () => {}
    });
  }

  onSkillCreated(skill: Skill): void {
    if (!this.skills.some(s => s.id === skill.id)) {
      this.skills = [...this.skills, skill].sort((a, b) => a.name.localeCompare(b.name));
    }
  }

  onSkillsChanged(): void {
    this.loadSkills();
    this.loadEmployees();
  }

  private loadEmployees(): void {
    this.isLoading = true;
    this.api.employees().subscribe({
      next: list => {
        this.employees = (list || []).map(e => this.toUiEmployee(e));
        this.isLoading = false;
      },
      error: err => {
        this.errorMessage = errorText(err, 'Failed to load employees.');
        this.isLoading = false;
      }
    });
  }

  private loadPendingRequests(): void {
    this.api.joinRequests('pending').subscribe({
      next: list => {
        this.pendingRequests = list || [];
        this.seedPlacementDefaults();
      },
      error: () => {}
    });
  }

  private seedPlacementDefaults(): void {
    const defaultDeptId = this.departments[0]?.id ?? 0;
    for (const req of this.pendingRequests) {
      if (!this.placementForms[req.id]) {
        this.placementForms[req.id] = {
          departmentId: defaultDeptId,
          role: (this.isCeo && req.requested_role === 'manager') ? 'manager' : 'employee',
          position: '',
          payRate: null
        };
      } else if (!this.placementForms[req.id].departmentId && defaultDeptId) {
        this.placementForms[req.id].departmentId = defaultDeptId;
      }
    }
  }

  private toUiEmployee(e: ApiEmployee): Employee {
    const dept = e.department && typeof e.department === 'object'
      ? { id: e.department.id, name: e.department.name }
      : { id: Number(e.department || 0), name: 'General' };
    return {
      id: e.id,
      name: e.name,
      email: e.email ?? null,
      position: e.position || '',
      department: dept,
      role: (e.role as 'ceo' | 'manager' | 'employee') || 'employee',
      productivityScore: e.productivity_score !== null && e.productivity_score !== undefined ? Number(e.productivity_score) : null,
      payRate: e.pay_rate !== null && e.pay_rate !== undefined ? Number(e.pay_rate) : null,
      skills: e.skills ?? [],
      skillsNames: e.skills_names ?? []
    };
  }

  private getInitialAddForm(): AddEmployeeForm {
    return {
      name: '',
      email: '',
      position: '',
      departmentId: this.departments?.[0]?.id ?? 0,
      role: 'employee',
      productivityScore: 7.0,
      payRate: 25.00,
      skillIds: []
    };
  }

  get filteredEmployees(): Employee[] {
    let result = this.employees;
    const query = this.searchQuery.trim().toLowerCase();

    if (query) {
      result = result.filter(emp =>
        emp.name.toLowerCase().includes(query) ||
        emp.position.toLowerCase().includes(query)
      );
    }

    if (this.selectedDeptId) {
      const deptId = Number(this.selectedDeptId);
      result = result.filter(emp => emp.department.id === deptId);
    }

    return result;
  }

  get hasActiveFilters(): boolean {
    return this.searchQuery.trim() !== '' || this.selectedDeptId !== '';
  }

  clearFilters(): void {
    this.searchQuery = '';
    this.selectedDeptId = '';
  }

  getProductivityBarWidth(score: number | null): string {
    if (score === null) return '0%';
    return Math.min(score * 10, 100) + '%';
  }

  getProductivityBarColor(score: number | null): string {
    if (score === null) return 'bg-slate-300';
    if (score >= 8) return 'bg-brand-600';
    if (score >= 5) return 'bg-amber-500';
    return 'bg-rose-500';
  }

  getRoleBadgeClasses(role: string): string {
    switch (role) {
      case 'ceo':      return 'bg-purple-100 text-purple-800';
      case 'manager':  return 'bg-blue-100 text-blue-800';
      default:         return 'bg-brand-100 text-brand-800';
    }
  }

  getRoleLabel(role: string): string {
    switch (role) {
      case 'ceo':      return 'CEO';
      case 'manager':  return 'Manager';
      default:         return 'Employee';
    }
  }

  formatPayRate(rate: number | null): string {
    if (rate === null) return '—';
    return '$' + rate.toFixed(2) + '/hr';
  }

  // Invite Code modal methods
  openInviteModal(): void {
    this.inviteRole = 'employee';
    this.inviteError = '';
    this.copiedCodeId = null;
    this.confirmRegenerateId = null;
    this.isInviteModalOpen = true;
    this.loadAndEnsureInviteCode(true);
  }

  closeInviteModal(): void {
    if (this.isInviteLoading) return;
    this.isInviteModalOpen = false;
    this.confirmRegenerateId = null;
    this.inviteError = '';
  }

  switchInviteRole(role: 'employee' | 'manager'): void {
    if (this.inviteRole === role) return;
    this.inviteRole = role;
    this.confirmRegenerateId = null;
    this.copiedCodeId = null;
    if (!this.activeInviteCode) {
      this.ensureInviteCode(role);
    }
  }

  private loadAndEnsureInviteCode(ensureIfMissing: boolean): void {
    this.isInviteLoading = true;
    this.inviteError = '';
    this.api.codes().subscribe({
      next: list => {
        this.inviteCodes = list || [];
        if (ensureIfMissing && !this.activeInviteCode) {
          this.ensureInviteCode(this.inviteRole);
        } else {
          this.isInviteLoading = false;
        }
      },
      error: err => {
        this.inviteError = errorText(err, 'Failed to load invite codes.');
        this.isInviteLoading = false;
      }
    });
  }

  ensureInviteCode(role: 'employee' | 'manager' = this.inviteRole): void {
    this.isInviteLoading = true;
    this.inviteError = '';
    this.api.ensureCode(role).subscribe({
      next: code => {
        this.upsertCode(code);
        this.isInviteLoading = false;
      },
      error: err => {
        this.inviteError = errorText(err, 'Failed to generate invite code.');
        this.isInviteLoading = false;
      }
    });
  }

  regenerateInviteCode(code: JoinCode): void {
    this.isInviteLoading = true;
    this.inviteError = '';
    this.confirmRegenerateId = null;
    this.api.regenerateCode(code.id).subscribe({
      next: fresh => {
        this.inviteCodes = this.inviteCodes.map(c =>
          c.role === fresh.role && c.is_active ? { ...c, is_active: false } : c
        );
        this.upsertCode(fresh);
        this.copiedCodeId = null;
        this.isInviteLoading = false;
      },
      error: err => {
        this.inviteError = errorText(err, 'Failed to regenerate code.');
        this.isInviteLoading = false;
      }
    });
  }

  revokeInviteCode(code: JoinCode): void {
    this.isInviteLoading = true;
    this.inviteError = '';
    this.confirmRegenerateId = null;
    this.api.revokeCode(code.id).subscribe({
      next: () => {
        this.inviteCodes = this.inviteCodes.map(c => c.id === code.id ? { ...c, is_active: false } : c);
        this.isInviteLoading = false;
      },
      error: err => {
        this.inviteError = errorText(err, 'Failed to revoke code.');
        this.isInviteLoading = false;
      }
    });
  }

  copyInviteCode(code: JoinCode): void {
    try {
      navigator.clipboard.writeText(code.code).then(
        () => { this.copiedCodeId = code.id; },
        () => undefined
      );
    } catch { /* clipboard unavailable */ }
  }

  private upsertCode(code: JoinCode): void {
    const idx = this.inviteCodes.findIndex(c => c.id === code.id);
    if (idx >= 0) {
      this.inviteCodes[idx] = code;
      this.inviteCodes = [...this.inviteCodes];
    } else {
      this.inviteCodes = [code, ...this.inviteCodes];
    }
  }

  // Pending Join Request placement methods
  acceptPendingRequest(req: JoinRequestItem): void {
    const form = this.placementForms[req.id];
    if (!form || !form.departmentId) {
      this.errorMessage = 'Please select a department before approving.';
      return;
    }
    this.resolvingRequestId = req.id;
    this.errorMessage = '';

    this.api.acceptJoinRequest(req.id, {
      department: Number(form.departmentId),
      role: (this.isCeo ? form.role : 'employee') as Role,
      position: form.position.trim(),
      pay_rate: form.payRate !== null && form.payRate !== undefined ? Number(form.payRate) : null
    }).subscribe({
      next: createdEmp => {
        this.employees = [this.toUiEmployee(createdEmp), ...this.employees];
        this.pendingRequests = this.pendingRequests.filter(r => r.id !== req.id);
        delete this.placementForms[req.id];
        this.resolvingRequestId = null;
      },
      error: err => {
        this.errorMessage = errorText(err, 'Failed to approve request.');
        this.resolvingRequestId = null;
      }
    });
  }

  declinePendingRequest(req: JoinRequestItem): void {
    this.resolvingRequestId = req.id;
    this.errorMessage = '';
    this.api.declineJoinRequest(req.id).subscribe({
      next: () => {
        this.pendingRequests = this.pendingRequests.filter(r => r.id !== req.id);
        delete this.placementForms[req.id];
        this.resolvingRequestId = null;
      },
      error: err => {
        this.errorMessage = errorText(err, 'Failed to decline request.');
        this.resolvingRequestId = null;
      }
    });
  }

  // Delete modal methods
  openDeleteModal(emp: Employee): void {
    this.employeeToDelete = emp;
  }

  closeDeleteModal(): void {
    if (this.isDeleting) return;
    this.employeeToDelete = null;
  }

  confirmDelete(): void {
    if (!this.employeeToDelete) return;
    const idToDelete = this.employeeToDelete.id;
    this.isDeleting = true;
    this.errorMessage = '';

    this.api.removeEmployee(idToDelete).subscribe({
      next: () => {
        this.employees = this.employees.filter(e => e.id !== idToDelete);
        this.isDeleting = false;
        this.employeeToDelete = null;
      },
      error: err => {
        this.errorMessage = errorText(err, 'Failed to delete employee.');
        this.isDeleting = false;
        this.employeeToDelete = null;
      }
    });
  }

  // Edit modal methods
  openEditModal(emp: Employee): void {
    this.errorMessage = '';
    this.editingEmployee = {
      id: emp.id,
      name: emp.name,
      email: emp.email ?? '',
      position: emp.position,
      departmentId: emp.department.id,
      role: emp.role,
      productivityScore: emp.productivityScore,
      payRate: emp.payRate,
      skillIds: [...emp.skills]
    };
  }

  closeEditModal(): void {
    if (this.isSavingEdit) return;
    this.editingEmployee = null;
  }

  saveEdit(): void {
    if (!this.editingEmployee) return;
    this.isSavingEdit = true;
    this.errorMessage = '';
    const empId = this.editingEmployee.id;

    const payload: Record<string, unknown> = {
      name: this.editingEmployee.name.trim(),
      position: this.editingEmployee.position.trim(),
      department: Number(this.editingEmployee.departmentId),
      role: this.editingEmployee.role,
      productivity_score: this.editingEmployee.productivityScore !== null && this.editingEmployee.productivityScore !== undefined ? Number(this.editingEmployee.productivityScore) : null,
      pay_rate: this.editingEmployee.payRate !== null && this.editingEmployee.payRate !== undefined ? Number(this.editingEmployee.payRate) : null,
      skills: this.editingEmployee.skillIds
    };
    if (this.editingEmployee.email.trim()) {
      payload['email'] = this.editingEmployee.email.trim();
    }

    this.api.updateEmployee(empId, payload).subscribe({
      next: updatedEmp => {
        const mapped = this.toUiEmployee(updatedEmp);
        const index = this.employees.findIndex(e => e.id === empId);
        if (index !== -1) {
          this.employees[index] = mapped;
        }
        this.isSavingEdit = false;
        this.editingEmployee = null;
      },
      error: err => {
        this.errorMessage = errorText(err, 'Failed to update employee.');
        this.isSavingEdit = false;
      }
    });
  }

  // Add modal methods (for modalOnly scheduler shortcut)
  openAddModal(): void {
    this.errorMessage = '';
    this.newEmployee = this.getInitialAddForm();
    this.isAddModalOpen = true;
  }

  closeAddModal(): void {
    if (this.isAdding) return;
    this.isAddModalOpen = false;
  }

  saveNewEmployee(): void {
    if (!this.newEmployee.name.trim() || !this.newEmployee.position.trim()) return;
    if (!this.newEmployee.departmentId) {
      this.errorMessage = 'Please select a department.';
      return;
    }
    this.isAdding = true;
    this.errorMessage = '';

    const payload: Record<string, unknown> = {
      name: this.newEmployee.name.trim(),
      position: this.newEmployee.position.trim(),
      department: Number(this.newEmployee.departmentId),
      role: this.newEmployee.role,
      productivity_score: this.newEmployee.productivityScore !== null && this.newEmployee.productivityScore !== undefined ? Number(this.newEmployee.productivityScore) : null,
      pay_rate: this.newEmployee.payRate !== null && this.newEmployee.payRate !== undefined ? Number(this.newEmployee.payRate) : null,
      skills: this.newEmployee.skillIds
    };
    if (this.newEmployee.email.trim()) {
      payload['email'] = this.newEmployee.email.trim();
    }

    this.api.addRosterEmployee(payload).subscribe({
      next: createdEmp => {
        const created = this.toUiEmployee(createdEmp);
        this.employees.unshift(created);

        if (this.currentShift) {
          this.api.assign(this.currentShift.id, created.id, {}, '', this.currentShift).subscribe({
            next: updatedShift => {
              this.isAdding = false;
              this.isAddModalOpen = false;
              this.employeeAdded.emit({ employee: created, shift: updatedShift });
            },
            error: () => {
              this.isAdding = false;
              this.isAddModalOpen = false;
              this.employeeAdded.emit({ employee: created });
            }
          });
        } else {
          this.isAdding = false;
          this.isAddModalOpen = false;
          this.employeeAdded.emit({ employee: created });
        }
      },
      error: err => {
        this.errorMessage = errorText(err, 'Failed to add employee.');
        this.isAdding = false;
      }
    });
  }
}
