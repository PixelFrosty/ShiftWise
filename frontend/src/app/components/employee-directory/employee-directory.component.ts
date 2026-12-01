import { Component, EventEmitter, Input, OnInit, Output, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService, Employee as ApiEmployee, Shift } from '../../core/api.service';
import { errorText } from '../../core/models';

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
}

export interface AddEmployeeForm {
  name: string;
  email: string;
  position: string;
  departmentId: number;
  role: 'ceo' | 'manager' | 'employee';
  productivityScore: number | null;
  payRate: number | null;
}

@Component({
  selector: 'app-employee-directory',
  standalone: true,
  imports: [FormsModule, RouterLink],
  templateUrl: './employee-directory.component.html',
  styleUrl: './employee-directory.component.scss'
})
export class EmployeeDirectoryComponent implements OnInit {
  private api = inject(ApiService);

  @Input() currentShift: Shift | null = null;
  @Input() modalOnly = false;
  @Output() employeeAdded = new EventEmitter<any>();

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

  departments: Department[] = [];
  employees: Employee[] = [];

  // Add modal state
  isAddModalOpen = false;
  isAdding = false;
  newEmployee: AddEmployeeForm = this.getInitialAddForm();

  ngOnInit(): void {
    this.api.departments().subscribe({
      next: list => {
        this.departments = (list || []).map(d => ({ id: d.id, name: d.name }));
        if (!this.newEmployee.departmentId && this.departments.length) {
          this.newEmployee.departmentId = this.departments[0].id;
        }
      },
      error: err => {
        this.errorMessage = errorText(err, 'Failed to load departments.');
      }
    });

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
      payRate: e.pay_rate !== null && e.pay_rate !== undefined ? Number(e.pay_rate) : null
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
      payRate: 25.00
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
      payRate: emp.payRate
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
      pay_rate: this.editingEmployee.payRate !== null && this.editingEmployee.payRate !== undefined ? Number(this.editingEmployee.payRate) : null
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

  // Add modal methods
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
      pay_rate: this.newEmployee.payRate !== null && this.newEmployee.payRate !== undefined ? Number(this.newEmployee.payRate) : null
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
