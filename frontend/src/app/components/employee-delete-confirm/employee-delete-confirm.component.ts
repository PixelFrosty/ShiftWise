import { Component, OnInit, inject } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { errorText } from '../../core/models';

export interface EmployeeSummary {
  id: number;
  name: string;
  position: string;
  department: string;
}

@Component({
  selector: 'app-employee-delete-confirm',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './employee-delete-confirm.component.html',
  styleUrl: './employee-delete-confirm.component.scss'
})
export class EmployeeDeleteConfirmComponent implements OnInit {
  private api = inject(ApiService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  employee: EmployeeSummary | null = null;
  isDeleting = false;
  errorMessage = '';

  ngOnInit(): void {
    const id = Number(this.route.snapshot.paramMap.get('id'));
    if (!id) {
      this.router.navigate(['/employees']);
      return;
    }

    this.api.employees().subscribe({
      next: list => {
        const match = list.find(e => e.id === id);
        if (!match) {
          this.router.navigate(['/employees']);
          return;
        }
        this.employee = {
          id: match.id,
          name: match.name,
          position: match.position,
          department: match.department?.name || 'General'
        };
      },
      error: err => {
        this.errorMessage = errorText(err, 'Failed to load employee.');
      }
    });
  }

  onConfirmDelete(): void {
    if (!this.employee || this.isDeleting) return;
    this.isDeleting = true;
    this.errorMessage = '';

    this.api.removeEmployee(this.employee.id).subscribe({
      next: () => {
        this.isDeleting = false;
        this.router.navigate(['/employees']);
      },
      error: err => {
        this.isDeleting = false;
        this.errorMessage = errorText(err, 'Failed to delete employee.');
      }
    });
  }
}
