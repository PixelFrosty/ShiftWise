import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, forkJoin, map } from 'rxjs';
import { API_URL } from './api';
import { AuthService } from './auth.service';
import { DepartmentRef, Me, MyProfile, Role } from './models';

export interface Department extends DepartmentRef { employee_count: number; managers: string[]; }

export interface Project {
  id: number; company: number; department: number | null; department_name: string | null; name: string;
  description: string; priority: 'low' | 'medium' | 'high'; is_active: boolean; can_edit: boolean;
  tasks: TaskItem[]; task_counts: { total: number; done: number };
}

export interface Skill {
  id: number;
  company: number;
  company_name?: string;
  name: string;
  description: string;
  employees_count?: number;
  tasks_count?: number;
}

export interface Employee {
  id: number;
  user_id: number;
  first_name: string;
  last_name: string;
  name: string;
  email: string | null;
  position: string;
  department: DepartmentRef;
  extra_departments: DepartmentRef[];   // other departments they also work in (home = department)
  role: Role;
  productivity_score: number | null;
  pay_rate: number | null;
  managed_department_ids: number[];
  is_roster: boolean;
  employment_type: 'full_time' | 'part_time';
  allow_overtime: boolean;
  date_of_birth: string | null;
  age: number | null;
  is_minor: boolean;
  skills?: number[];
  skills_names?: string[];
  pending_transfer: { id: number; to_department: DepartmentRef } | null;
}

export interface JoinCode {
  id: number;
  company: number;
  code: string;
  role: 'manager' | 'employee';
  is_active: boolean;
  uses_count: number;
  created_by: number | null;
  created_by_name: string | null;
  created_at: string;
}

export interface JoinRequestItem {
  id: number;
  user: number;
  user_name: string;
  user_email: string;
  company: number;
  company_name: string;
  join_code: number | null;
  code_value: string | null;
  requested_role: 'manager' | 'employee';
  status: 'pending' | 'accepted' | 'declined';
  reviewed_by: number | null;
  created_at: string;
  resolved_at: string | null;
}

export interface TransferRequest {
  id: number;
  status: 'pending' | 'accepted' | 'rejected';
  employee: { id: number; name: string };
  from_department: DepartmentRef;
  to_department: DepartmentRef;
  requested_by: string | null;
  created_at: string;
  resolved_at: string | null;
}

export interface AppNotification {
  id: number;
  kind: 'transfer_request' | 'transfer_result' | 'no_manager' | 'info' | 'shift_request';
  message: string;
  is_read: boolean;
  created_at: string;
  transfer_request: TransferRequest | null;
  shift_request: ShiftRequest | null;
}

export interface TimeOff {
  id: number;
  employee: number;
  employee_name?: string;
  start_date: string;
  end_date: string;
  reason: string;
  status: 'pending' | 'approved' | 'denied';
}

export interface Slot {
  id: number;
  employee: number;
  day_of_week: number;
  day_name: string;
  start_time: string;
  end_time: string;
}

/** note: what the manager / General Manager wants this person to do (only the person and their managers get it). */
export interface ShiftPerson { id: number; employee_id: number; name: string; is_roster: boolean; is_minor: boolean; note: string; }

export type TaskStatus = 'todo' | 'in_progress' | 'done';

export interface TaskItem {
  id: number;
  company: number;
  name: string;
  description: string;
  priority: 'low' | 'medium' | 'high';
  status?: TaskStatus;
  due_date?: string | null;
  preferred_window: string;
  preferred_day?: number | null;
  preferred_day_name?: string | null;
  is_recurring: boolean;
  required_people: number;
  duration_hours: number;
  skills: number[];
  skills_names?: string[];
  project: number | null;
  project_name?: string | null;
  department: number | null;
  department_name?: string | null;
  employee: number | null;
  employee_name?: string | null;
  assigned_to_me?: boolean;
}

export interface ScheduleRecord {
  id: number;
  task: number | null;
  task_name: string;
  employee: number | null;
  employee_name: string | null;
  shift_date: string;
  start_time: string;
  end_time: string;
  status: string;
  notes: string;
  task_required_people?: number | null;
  department?: number | null;
  department_name?: string | null;
  created_at?: string;
  modified_at?: string;
}

export interface Shift {
  id: number;
  department: DepartmentRef;
  name: string;
  shift_date: string;   // YYYY-MM-DD
  start_time: string;   // HH:MM
  end_time: string;
  headcount: number;
  outside_hours: boolean;
  open_count: number;
  assignments: ShiftPerson[];
  task?: number | null;
  schedule_ids?: number[];
  unassigned_schedule_ids?: number[];
}

export interface Publication {
  department: { id: number; name: string }; week_start: string;
  published: boolean; published_at: string | null; published_by: string | null;
}
/** What a manager looks over before posting a week. */
export interface PostReview extends Publication {
  week_label: string; shift_count: number; slots: number; filled: number; open_slots: number;
  open_shifts: string[]; warnings: string[]; people: { name: string; hours: number; shifts: number }[];
}

export interface AssignShiftDetail {
  schedule_id: number;
  task_name: string;
  shift_date: string;
  start_time: string;
  end_time: string;
  employee_id: number;
  employee_name: string;
}

export interface AssignShiftsPayload {
  company_id: number;
  week_start: string;
  department_id?: number | null;
  forced_groups?: number[][];
}

export interface AssignShiftsResult {
  company_id: number;
  week_start: string;
  week_end: string;
  solver_status: string;
  total_unassigned_slots: number;
  slots_filled: number;
  unfillable_slots: number;
  average_compatibility_score: number | null;
  assigned_shifts: AssignShiftDetail[];
  unfillable_details?: any[];
}

export interface AutoScheduleResult {
  created: number;
  open_before: number;
  open_after: number;
  notes: string[];
  solver_status?: string;
  average_compatibility_score?: number | null;
  assigned_shifts?: AssignShiftDetail[];
  unfillable_details?: any[];
}

export interface GenerateShiftsPayload {
  company_id: number;
  week_start: string;
  department_id?: number | null;
  clear_existing?: boolean;
}

export interface GenerateShiftsResult {
  company_id: number;
  week_start: string;
  week_end: string;
  total_shifts_generated: number;
  pre_assigned_shifts: number;
  unassigned_shifts: number;
  days_with_shifts: string[];
  warnings: string[];
}

export interface ShiftTemplate { id: number; name: string; start_time: string; end_time: string; headcount: number; created_by: string | null; }

export interface ScheduleBrief { id: number; shift_date: string; start_time: string; end_time: string; label: string; department: string; }

export interface ShiftRequest {
  id: number;
  kind: 'give' | 'take' | 'swap' | 'offer';   // offer = give my shift to the whole department
  status: 'pending' | 'accepted' | 'declined' | 'cancelled';
  requester: { id: number; name: string };
  target: { id: number; name: string } | null;   // empty for an offer nobody has accepted yet
  schedule: ScheduleBrief;
  other_schedule: ScheduleBrief | null;
  created_at: string;
}

export interface CompatibilityGroup {
  id: number;
  score: number;
  employees: { id: number; name: string; department: string }[];
  rated_by: string | null;
  updated_at: string;
}

export interface CompatibilityPair {
  id: number;
  employee_a: number;
  employee_a_name: string;
  employee_b: number;
  employee_b_name: string;
  score: number;
  rated_by?: string | number | null;
}

export interface TransferOutcome { outcome: 'done' | 'pending'; employee: Employee; }

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);
  private auth = inject(AuthService);

  private companyId(explicit?: number): number | undefined {
    return explicit ?? this.auth.me()?.profile?.company?.id;
  }

  // departments
  departments(companyId?: number): Observable<Department[]> {
    let params = new HttpParams();
    const cid = this.companyId(companyId);
    if (cid !== undefined) { params = params.set('company', cid); }
    return this.http.get<Department[]>(`${API_URL}/departments/`, { params });
  }
  addDepartment(name: string, company?: number): Observable<Department> {
    const cid = this.companyId(company);
    return this.http.post<Department>(`${API_URL}/departments/`, cid !== undefined ? { name, company: cid } : { name });
  }
  renameDepartment(id: number, name: string): Observable<Department> { return this.http.patch<Department>(`${API_URL}/departments/${id}/`, { name }); }
  deleteDepartment(id: number): Observable<void> { return this.http.delete<void>(`${API_URL}/departments/${id}/`); }

  private latestShifts: Shift[] = [];

  // employees
  employees(companyId?: number): Observable<Employee[]> {
    let params = new HttpParams();
    const cid = this.companyId(companyId);
    if (cid !== undefined) { params = params.set('company', cid); }
    return this.http.get<Employee[]>(`${API_URL}/employees/`, { params });
  }

  addRosterEmployee(body: Record<string, unknown>): Observable<Employee> {
    const cid = this.companyId(typeof body['company'] === 'number' ? body['company'] : undefined);
    const payload = cid !== undefined && body['company'] === undefined ? { ...body, company: cid } : body;
    return this.http.post<Employee>(`${API_URL}/employees/`, payload);
  }

  updateEmployee(id: number, body: Record<string, unknown>): Observable<Employee> {
    return this.http.patch<Employee>(`${API_URL}/employees/${id}/`, body);
  }

  removeEmployee(id: number): Observable<void> {
    return this.http.delete<void>(`${API_URL}/employees/${id}/`);
  }

  transfer(id: number, department: number): Observable<TransferOutcome> { return this.http.post<TransferOutcome>(`${API_URL}/employees/${id}/transfer/`, { department }); }

  // compatibility scores (managers and General Manager)
  pairwiseCompatibility(companyId?: number): Observable<CompatibilityPair[]> {
    let params = new HttpParams();
    const cid = this.companyId(companyId);
    if (cid !== undefined) { params = params.set('company', cid); }
    return this.http.get<CompatibilityPair[]>(`${API_URL}/compatibility/`, { params });
  }

  savePairwiseScore(employee_a: number, employee_b: number, score: number, id?: number | null): Observable<CompatibilityPair> {
    if (id) {
      return this.http.patch<CompatibilityPair>(`${API_URL}/compatibility/${id}/`, { score });
    }
    const sortedA = Math.min(employee_a, employee_b);
    const sortedB = Math.max(employee_a, employee_b);
    return this.http.post<CompatibilityPair>(`${API_URL}/compatibility/`, { employee_a: sortedA, employee_b: sortedB, score });
  }

  deletePairwiseScore(id: number): Observable<void> {
    return this.http.delete<void>(`${API_URL}/compatibility/${id}/`);
  }

  compatibilityGroups(): Observable<CompatibilityGroup[]> { return this.http.get<CompatibilityGroup[]>(`${API_URL}/compatibility-groups/`); }
  rateGroup(employees: number[], score: number): Observable<CompatibilityGroup> { return this.http.post<CompatibilityGroup>(`${API_URL}/compatibility-groups/`, { employees, score }); }
  deleteGroup(id: number): Observable<void> { return this.http.delete<void>(`${API_URL}/compatibility-groups/${id}/`); }

  // join codes & join requests
  codes(companyId?: number): Observable<JoinCode[]> {
    let params = new HttpParams();
    const cid = this.companyId(companyId);
    if (cid !== undefined) { params = params.set('company', cid); }
    return this.http.get<JoinCode[]>(`${API_URL}/join-codes/`, { params });
  }
  ensureCode(role: 'manager' | 'employee' = 'employee', companyId?: number): Observable<JoinCode> {
    const cid = this.companyId(companyId);
    return this.http.post<JoinCode>(`${API_URL}/join-codes/ensure/`, cid !== undefined ? { role, company: cid } : { role });
  }
  regenerateCode(id: number): Observable<JoinCode> {
    return this.http.post<JoinCode>(`${API_URL}/join-codes/${id}/regenerate/`, {});
  }
  revokeCode(id: number): Observable<void> { return this.http.delete<void>(`${API_URL}/join-codes/${id}/`); }

  joinRequests(status = 'pending', companyId?: number): Observable<JoinRequestItem[]> {
    let params = new HttpParams();
    const cid = this.companyId(companyId);
    if (cid !== undefined) { params = params.set('company', cid); }
    if (status) { params = params.set('status', status); }
    return this.http.get<JoinRequestItem[]>(`${API_URL}/join-requests/`, { params });
  }
  acceptJoinRequest(
    id: number,
    body: { department: number; role?: Role; position?: string; pay_rate?: number | null; productivity_score?: number | null }
  ): Observable<Employee> {
    return this.http.post<Employee>(`${API_URL}/join-requests/${id}/accept/`, body);
  }
  declineJoinRequest(id: number): Observable<JoinRequestItem> {
    return this.http.post<JoinRequestItem>(`${API_URL}/join-requests/${id}/decline/`, {});
  }
  withdrawJoinRequest(id: number): Observable<void> {
    return this.http.delete<void>(`${API_URL}/join-requests/${id}/`);
  }

  // transfers and notifications
  acceptTransfer(id: number): Observable<TransferRequest> { return this.http.post<TransferRequest>(`${API_URL}/transfer-requests/${id}/accept/`, {}); }
  rejectTransfer(id: number): Observable<TransferRequest> { return this.http.post<TransferRequest>(`${API_URL}/transfer-requests/${id}/reject/`, {}); }
  notifications(): Observable<AppNotification[]> { return this.http.get<AppNotification[]>(`${API_URL}/notifications/`); }
  markRead(id: number): Observable<{ unread_notifications: number }> { return this.http.post<{ unread_notifications: number }>(`${API_URL}/notifications/${id}/read/`, {}); }
  markAllRead(): Observable<{ unread_notifications: number }> { return this.http.post<{ unread_notifications: number }>(`${API_URL}/notifications/read-all/`, {}); }

  // projects
  projects(companyId?: number): Observable<Project[]> {
    let params = new HttpParams();
    const cid = this.companyId(companyId);
    if (cid !== undefined) { params = params.set('company', cid); }
    return this.http.get<Project[]>(`${API_URL}/projects/`, { params });
  }
  projectPeople(department: number | null): Observable<{ id: number; name: string }[]> {
    let params = new HttpParams();
    const cid = this.companyId();
    if (cid !== undefined) { params = params.set('company', cid); }
    if (department) { params = params.set('department', department); }
    return this.http.get<{ id: number; name: string }[]>(`${API_URL}/projects/people/`, { params });
  }
  saveProject(id: number | null, body: Partial<Project> & { company?: number }): Observable<Project> {
    if (id) {
      return this.http.patch<Project>(`${API_URL}/projects/${id}/`, body);
    }
    const cid = this.companyId(body.company);
    const payload = cid !== undefined && body.company === undefined ? { ...body, company: cid } : body;
    return this.http.post<Project>(`${API_URL}/projects/`, payload);
  }
  deleteProject(id: number): Observable<void> {
    return this.http.delete<void>(`${API_URL}/projects/${id}/`);
  }

  // time off
  timeOff(status?: string, dateFrom?: string, dateTo?: string, department?: number | null): Observable<TimeOff[]> {
    let params = new HttpParams();
    const cid = this.companyId();
    if (cid !== undefined) { params = params.set('company', cid); }
    if (status) { params = params.set('status', status); }
    if (dateFrom) { params = params.set('date_from', dateFrom); }
    if (dateTo) { params = params.set('date_to', dateTo); }
    if (department !== null && department !== undefined) { params = params.set('department', department); }
    return this.http.get<TimeOff[]>(`${API_URL}/time-off/`, { params });
  }
  requestTimeOff(body: { employee?: number; start_date: string; end_date: string; reason: string }): Observable<TimeOff> {
    return this.http.post<TimeOff>(`${API_URL}/time-off/`, body);
  }
  decideTimeOff(id: number, status: 'approved' | 'denied'): Observable<TimeOff> { return this.http.patch<TimeOff>(`${API_URL}/time-off/${id}/`, { status }); }
  withdrawTimeOff(id: number): Observable<void> { return this.http.delete<void>(`${API_URL}/time-off/${id}/`); }

  // availability (recurring weekly slots)
  availability(): Observable<Slot[]> { return this.http.get<Slot[]>(`${API_URL}/availability/`); }
  addSlot(body: { employee: number; day_of_week: number; start_time: string; end_time: string }): Observable<Slot> { return this.http.post<Slot>(`${API_URL}/availability/`, body); }
  /** Weekdays (0 = Monday) the employee ticked "not available". Unticked days with no slots are available all day. */
  unavailableDays(): Observable<{ employee: number; unavailable_days: number[] }> { return this.http.get<{ employee: number; unavailable_days: number[] }>(`${API_URL}/availability/days/`); }
  setUnavailableDays(days: number[]): Observable<{ employee: number; unavailable_days: number[] }> { return this.http.put<{ employee: number; unavailable_days: number[] }>(`${API_URL}/availability/days/`, { unavailable_days: days }); }
  removeSlot(id: number): Observable<void> { return this.http.delete<void>(`${API_URL}/availability/${id}/`); }

  // tasks
  tasks(department?: number | null, companyId?: number, projectId?: number | null): Observable<TaskItem[]> {
    let params = new HttpParams();
    const cid = this.companyId(companyId);
    if (cid !== undefined) { params = params.set('company', cid); }
    if (department !== null && department !== undefined) { params = params.set('department', department); }
    if (projectId !== null && projectId !== undefined) { params = params.set('project', projectId); }
    return this.http.get<TaskItem[]>(`${API_URL}/tasks/`, { params });
  }

  createTask(body: Partial<TaskItem>): Observable<TaskItem> {
    const payload: Partial<TaskItem> = {
      company: this.companyId(body.company),
      name: body.name,
      description: body.description ?? '',
      priority: body.priority || 'medium',
      status: body.status || 'todo',
      due_date: body.due_date ?? null,
      preferred_window: body.preferred_window || 'flexible',
      preferred_day: body.preferred_day ?? null,
      is_recurring: body.is_recurring ?? false,
      required_people: body.required_people ?? 1,
      duration_hours: body.duration_hours ?? 1,
      skills: body.skills ?? [],
      project: body.project ?? null,
      department: body.department ?? null,
      employee: body.employee ?? null
    };
    return this.http.post<TaskItem>(`${API_URL}/tasks/`, payload);
  }

  updateTask(id: number, body: Partial<TaskItem>): Observable<TaskItem> {
    return this.http.patch<TaskItem>(`${API_URL}/tasks/${id}/`, body);
  }

  deleteTask(id: number): Observable<void> {
    return this.http.delete<void>(`${API_URL}/tasks/${id}/`);
  }

  // skills API
  skills(company?: number): Observable<Skill[]> {
    let params = new HttpParams();
    const cid = this.companyId(company);
    if (cid !== undefined) {
      params = params.set('company', cid);
    }
    return this.http.get<Skill[]>(`${API_URL}/skills/`, { params });
  }

  createSkill(body: { company?: number; name: string; description?: string }): Observable<Skill> {
    const cid = this.companyId(body.company);
    return this.http.post<Skill>(`${API_URL}/skills/`, cid !== undefined ? { ...body, company: cid } : body);
  }

  updateSkill(id: number, body: { name?: string; description?: string }): Observable<Skill> {
    return this.http.patch<Skill>(`${API_URL}/skills/${id}/`, body);
  }

  deleteSkill(id: number): Observable<void> {
    return this.http.delete<void>(`${API_URL}/skills/${id}/`);
  }

  // schedules API
  schedules(department: number | null, date_from: string, date_to: string): Observable<ScheduleRecord[]> {
    let params = new HttpParams().set('date_from', date_from).set('date_to', date_to);
    if (department !== null) {
      params = params.set('department', department);
    }
    return this.http.get<ScheduleRecord[]>(`${API_URL}/schedules/`, { params });
  }

  groupSchedulesToShifts(records: ScheduleRecord[], tasks: TaskItem[], deptFallbackId: number | null): Shift[] {
    const taskMap = new Map<number, TaskItem>(tasks.map(t => [t.id, t]));
    const groups = new Map<string, ScheduleRecord[]>();
    for (const r of records) {
      const start = (r.start_time || '09:00').slice(0, 5);
      const end = (r.end_time || '17:00').slice(0, 5);
      const groupKey = `${r.shift_date}_${start}_${end}_${r.task ?? r.task_name}`;
      const list = groups.get(groupKey) || [];
      list.push(r);
      groups.set(groupKey, list);
    }

    const shifts: Shift[] = [];
    for (const [_, rows] of groups) {
      const first = rows[0];
      const start = (first.start_time || '09:00').slice(0, 5);
      const end = (first.end_time || '17:00').slice(0, 5);
      const task = first.task ? taskMap.get(first.task) : tasks.find(t => t.name === first.task_name);
      const headcount = Math.max(1, rows.length);

      const assignedRows = rows.filter(r => r.employee !== null && r.employee !== undefined);
      const unassignedRows = rows.filter(r => r.employee === null || r.employee === undefined);

      const assignments: ShiftPerson[] = assignedRows.map(r => ({
        id: r.id,
        employee_id: r.employee!,
        name: r.employee_name || `Employee #${r.employee}`,
        is_roster: false,
        is_minor: false,
        note: r.notes || ''
      }));

      const deptId = first.department ?? (typeof task?.department === 'number' ? task.department : deptFallbackId ?? 0);
      const deptName = first.department_name || task?.department_name || 'General';

      const shiftName = (first.task_name && first.task_name !== 'Shift' ? first.task_name : (task?.name || first.task_name || 'Shift')).trim();

      shifts.push({
        id: first.id,
        department: { id: deptId, name: deptName },
        name: shiftName,
        shift_date: first.shift_date,
        start_time: start,
        end_time: end,
        headcount: headcount,
        outside_hours: false,
        open_count: Math.max(0, headcount - assignments.length),
        assignments: assignments,
        task: first.task,
        schedule_ids: rows.map(r => r.id),
        unassigned_schedule_ids: unassignedRows.map(r => r.id)
      });
    }

    return shifts;
  }

  // hours of operation, shifts, templates, shift requests
  setCompanyHours(
    hours: { day_of_week: number; open_time: string | null; close_time: string | null; is_closed: boolean }[]
  ): Observable<MyProfile['company']> {
    return this.http.patch<MyProfile['company']>(`${API_URL}/company/`, { hours });
  }
  setHours(open_time: string, close_time: string): Observable<MyProfile['company']> {
    return this.http.patch<MyProfile['company']>(`${API_URL}/company/`, { open_time, close_time });
  }

  /** Without a department: every shift I may see that week (an employee's home and extra departments). */
  shifts(department: number | null, date_from: string, date_to: string): Observable<Shift[]> {
    let params = new HttpParams().set('date_from', date_from).set('date_to', date_to);
    if (department !== null) { params = params.set('department', department); }

    return forkJoin({
      schedules: this.http.get<ScheduleRecord[]>(`${API_URL}/schedules/`, { params }),
      tasks: this.tasks(department)
    }).pipe(
      map(({ schedules, tasks }) => {
        const mapped = this.groupSchedulesToShifts(schedules || [], tasks || [], department);
        this.latestShifts = mapped;
        return mapped;
      })
    );
  }

  createShift(body: Record<string, unknown>): Observable<Shift> {
    const deptId = typeof body['department'] === 'number' ? body['department'] : null;
    const task = typeof body['task'] === 'number' ? body['task'] : null;
    const taskName = (body['name'] as string) || (body['task_name'] as string) || 'Shift';
    const shiftDate = (body['shift_date'] as string) || '2026-11-09';
    const startTime = (body['start_time'] as string) || '09:00';
    const endTime = (body['end_time'] as string) || '17:00';
    const headcount = Number(body['headcount'] || 1);
    const employees = Array.isArray(body['employees']) ? body['employees'] : (body['employee'] ? [body['employee']] : []);

    const schedulePayload = {
      company: this.companyId(),
      department: deptId,
      task: task,
      task_name: taskName,
      shift_date: shiftDate,
      start_time: startTime,
      end_time: endTime,
      headcount: headcount,
      employees: employees,
      notes: (body['notes'] as string) || ''
    };

    return this.http.post<ScheduleRecord[] | ScheduleRecord>(`${API_URL}/schedules/`, schedulePayload).pipe(
      map(res => {
        const records = Array.isArray(res) ? res : [res];
        const first = records[0];
        const shiftId = first?.id || 0;

        const assignedList: ShiftPerson[] = [];
        for (const r of records) {
          if (r.employee) {
            assignedList.push({
              id: r.id,
              employee_id: r.employee,
              name: r.employee_name || `Employee #${r.employee}`,
              is_roster: false,
              is_minor: false,
              note: r.notes || ''
            });
          }
        }

        const resolvedDeptId = first?.department ?? deptId ?? 0;
        const resolvedDeptName = first?.department_name || 'General';

        const shift: Shift = {
          id: shiftId,
          department: { id: resolvedDeptId, name: resolvedDeptName },
          name: taskName,
          shift_date: shiftDate,
          start_time: startTime.slice(0, 5),
          end_time: endTime.slice(0, 5),
          headcount: headcount,
          outside_hours: !!body['allow_outside_hours'],
          open_count: Math.max(0, headcount - assignedList.length),
          assignments: assignedList,
          task: task,
          schedule_ids: records.map(r => r.id),
          unassigned_schedule_ids: records.filter(r => !r.employee).map(r => r.id)
        };
        return shift;
      })
    );
  }

  private replaceLatestShift(updated: Shift, prevId?: number): void {
    const targetId = prevId ?? updated.id;
    const idx = this.latestShifts.findIndex(x => x.id === targetId);
    if (idx >= 0) {
      this.latestShifts = this.latestShifts.map((x, i) => (i === idx ? updated : x));
    } else {
      this.latestShifts = [...this.latestShifts, updated];
    }
  }

  updateShift(id: number, body: Record<string, unknown>, shift?: Shift | null): Observable<Shift> {
    const current = shift || this.latestShifts.find(x => x.id === id);
    const scheduleIds = Array.isArray(body['schedule_ids']) && (body['schedule_ids'] as number[]).length
      ? (body['schedule_ids'] as number[])
      : (current?.schedule_ids?.length ? current.schedule_ids : [id]);

    const payload: Record<string, unknown> = {
      schedule_id: id,
      schedule_ids: scheduleIds
    };
    if (body['name'] !== undefined) { payload['task_name'] = body['name']; }
    if (body['start_time'] !== undefined) { payload['start_time'] = body['start_time']; }
    if (body['end_time'] !== undefined) { payload['end_time'] = body['end_time']; }
    if (body['headcount'] !== undefined) { payload['headcount'] = Number(body['headcount']); }

    return this.http.post<ScheduleRecord[]>(`${API_URL}/schedules/update-entry/`, payload).pipe(
      map(records => {
        const list = Array.isArray(records) ? records : [records];
        const first = list[0];
        const assignedRows = list.filter(r => r.employee !== null && r.employee !== undefined);
        const unassignedRows = list.filter(r => r.employee === null || r.employee === undefined);
        const headcount = list.length || Number(body['headcount'] ?? current?.headcount ?? 1);
        const existingAssignments = new Map((current?.assignments || []).map(a => [a.id, a]));
        const assignments: ShiftPerson[] = assignedRows.map(r => {
          const prev = existingAssignments.get(r.id);
          return {
            id: r.id,
            employee_id: r.employee!,
            name: r.employee_name || prev?.name || `Employee #${r.employee}`,
            is_roster: prev?.is_roster ?? false,
            is_minor: prev?.is_minor ?? false,
            note: r.notes ?? prev?.note ?? ''
          };
        });
        const updated: Shift = {
          id: first?.id ?? id,
          department: current?.department ?? { id: first?.department ?? 0, name: first?.department_name || 'General' },
          name: first?.task_name || (body['name'] as string) || current?.name || 'Shift',
          shift_date: first?.shift_date || current?.shift_date || '',
          start_time: (first?.start_time?.slice(0, 5)) || current?.start_time || '09:00',
          end_time: (first?.end_time?.slice(0, 5)) || current?.end_time || '17:00',
          headcount,
          outside_hours: !!body['allow_outside_hours'] || !!current?.outside_hours,
          open_count: Math.max(0, headcount - assignments.length),
          assignments,
          task: first?.task ?? current?.task ?? null,
          schedule_ids: list.map(r => r.id),
          unassigned_schedule_ids: unassignedRows.map(r => r.id)
        };
        this.replaceLatestShift(updated, id);
        return updated;
      })
    );
  }

  deleteShift(id: number, scheduleIds?: number[]): Observable<void> {
    this.latestShifts = this.latestShifts.filter(s => s.id !== id);

    if (scheduleIds && scheduleIds.length) {
      return this.http.post<void>(`${API_URL}/schedules/delete-entry/`, { schedule_ids: scheduleIds });
    }
    return this.http.delete<void>(`${API_URL}/schedules/${id}/`);
  }

  assign(id: number, employee: number | number[], confirm: { timeOff?: boolean; warnings?: boolean } = {}, note = '', shift?: Shift | null): Observable<Shift> {
    const employeeIds = Array.isArray(employee) ? employee : [employee];

    const assignPayload = {
      schedule_id: id,
      task: shift?.task ?? null,
      task_name: shift?.name,
      shift_date: shift?.shift_date,
      start_time: shift?.start_time,
      end_time: shift?.end_time,
      employees: employeeIds,
      headcount: shift?.headcount,
      notes: note
    };

    return this.http.post<ScheduleRecord[]>(`${API_URL}/schedules/assign-employees/`, assignPayload).pipe(
      map(records => {
        let currentShift = shift || this.latestShifts.find(s => s.id === id);
        if (!currentShift) {
          const recDeptId = records[0]?.department ?? 0;
          const recDeptName = records[0]?.department_name || 'General';
          currentShift = {
            id,
            department: { id: recDeptId, name: recDeptName },
            name: shift?.name || 'Shift',
            shift_date: shift?.shift_date || '',
            start_time: shift?.start_time || '09:00',
            end_time: shift?.end_time || '17:00',
            headcount: shift?.headcount || 1,
            outside_hours: false,
            open_count: 0,
            assignments: []
          };
        }
        const updatedAssignments = [...(currentShift.assignments || [])];
        for (const rec of records) {
          if (rec.employee && !updatedAssignments.some(a => a.employee_id === rec.employee)) {
            updatedAssignments.push({
              id: rec.id,
              employee_id: rec.employee,
              name: rec.employee_name || `Employee #${rec.employee}`,
              is_roster: false,
              is_minor: false,
              note: rec.notes || note
            });
          }
        }
        const existingIds = new Set(currentShift.schedule_ids || []);
        for (const rec of records) {
          existingIds.add(rec.id);
        }
        const assignedIds = new Set(updatedAssignments.map(a => a.id));
        const updatedShift: Shift = {
          ...currentShift,
          assignments: updatedAssignments,
          open_count: Math.max(0, currentShift.headcount - updatedAssignments.length),
          schedule_ids: Array.from(existingIds),
          unassigned_schedule_ids: Array.from(existingIds).filter(sid => !assignedIds.has(sid))
        };
        this.replaceLatestShift(updatedShift);
        return updatedShift;
      })
    );
  }
  publication(department?: number | null, weekStart?: string): Observable<Publication> {
    let params = new HttpParams();
    if (weekStart) { params = params.set('week_start', weekStart); }
    if (department) { params = params.set('department', department); }
    return this.http.get<Publication>(`${API_URL}/shifts/publication/`, { params });
  }
  postReview(department?: number | null, weekStart?: string): Observable<PostReview> {
    let params = new HttpParams();
    if (weekStart) { params = params.set('week_start', weekStart); }
    if (department) { params = params.set('department', department); }
    return this.http.get<PostReview>(`${API_URL}/shifts/review/`, { params });
  }
  /** Both flags are the two steps (review, then "are you sure"); the server refuses to post without them. */
  publishWeek(department?: number | null, weekStart?: string): Observable<Publication> {
    const body: any = { week_start: weekStart, reviewed: true, confirmed: true };
    if (department) { body.department = department; }
    return this.http.post<Publication>(`${API_URL}/shifts/publish/`, body);
  }
  unpublishWeek(department?: number | null, weekStart?: string): Observable<Publication> {
    const body: any = { week_start: weekStart };
    if (department) { body.department = department; }
    return this.http.post<Publication>(`${API_URL}/shifts/unpublish/`, body);
  }
  autoSchedule(department: number, dateFrom: string, dateTo: string, confirmPending = false): Observable<AutoScheduleResult> {
    return this.http.post<AutoScheduleResult>(`${API_URL}/shifts/auto-schedule/`, {
      department, date_from: dateFrom, date_to: dateTo, ...(confirmPending ? { confirm_pending: true } : {})
    });
  }
  setNote(id: number, assignment: number, note: string, shift?: Shift | null): Observable<Shift> {
    return this.http.post<ScheduleRecord>(`${API_URL}/schedules/set-note/`, { schedule_id: assignment, note }).pipe(
      map(() => {
        const s = this.latestShifts.find(x => x.id === id) || shift;
        if (s) {
          const updatedShift: Shift = {
            ...s,
            assignments: s.assignments.map(a => a.id === assignment ? { ...a, note } : a)
          };
          this.replaceLatestShift(updatedShift);
          return updatedShift;
        }
        return {} as Shift;
      })
    );
  }
  unassign(id: number, assignment: number, shift?: Shift | null): Observable<Shift> {
    return this.http.post<ScheduleRecord>(`${API_URL}/schedules/unassign/`, { schedule_id: assignment }).pipe(
      map(() => {
        const s = this.latestShifts.find(x => x.id === id) || shift;
        if (s) {
          const updatedAssignments = s.assignments.filter(a => a.id !== assignment && a.employee_id !== assignment);
          const updatedShift: Shift = {
            ...s,
            assignments: updatedAssignments,
            open_count: Math.max(0, s.headcount - updatedAssignments.length),
            unassigned_schedule_ids: Array.from(new Set([...(s.unassigned_schedule_ids || []), assignment]))
          };
          this.replaceLatestShift(updatedShift);
          return updatedShift;
        }
        return {} as Shift;
      })
    );
  }
  templates(): Observable<ShiftTemplate[]> { return this.http.get<ShiftTemplate[]>(`${API_URL}/shift-templates/`); }
  createTemplate(body: Record<string, unknown>): Observable<ShiftTemplate> { return this.http.post<ShiftTemplate>(`${API_URL}/shift-templates/`, body); }
  deleteTemplate(id: number): Observable<void> { return this.http.delete<void>(`${API_URL}/shift-templates/${id}/`); }
  applyTemplate(template: number, department: number, dates: string[]): Observable<{ created: number; skipped: number }> {
    return this.http.post<{ created: number; skipped: number }>(`${API_URL}/shifts/apply-template/`, { template, department, dates });
  }
  generateShifts(payload: GenerateShiftsPayload): Observable<GenerateShiftsResult> {
    return this.http.post<GenerateShiftsResult>(`${API_URL}/schedules/generate/`, payload);
  }
  assignShifts(payload: AssignShiftsPayload): Observable<AssignShiftsResult> {
    return this.http.post<AssignShiftsResult>(`${API_URL}/schedules/assign/`, payload);
  }
  clearAssignments(payload: { company_id: number; week_start: string; department_id?: number | null; department_ids?: number[] }): Observable<{ cleared_count: number }> {
    return this.http.post<{ cleared_count: number }>(`${API_URL}/schedules/clear-assignments/`, payload);
  }
  clearShifts(payload: { company_id: number; week_start: string; department_id?: number | null; department_ids?: number[] }): Observable<{ deleted_count: number }> {
    return this.http.post<{ deleted_count: number }>(`${API_URL}/schedules/clear-shifts/`, payload);
  }
  /** People in one of my departments (default: my home department) who can answer shift requests. */
  coworkers(department?: number): Observable<{ id: number; name: string }[]> {
    const params = department ? new HttpParams().set('department', department) : new HttpParams();
    return this.http.get<{ id: number; name: string }[]>(`${API_URL}/coworkers/`, { params });
  }
  requestShift(body: Record<string, unknown>): Observable<ShiftRequest> { return this.http.post<ShiftRequest>(`${API_URL}/shift-requests/`, body); }
  acceptShiftRequest(id: number): Observable<ShiftRequest> { return this.http.post<ShiftRequest>(`${API_URL}/shift-requests/${id}/accept/`, {}); }
  declineShiftRequest(id: number): Observable<ShiftRequest> { return this.http.post<ShiftRequest>(`${API_URL}/shift-requests/${id}/decline/`, {}); }

  // account & company management
  leaveCompany(body: { company_name: string; password?: string }): Observable<Me> {
    return this.http.post<Me>(`${API_URL}/me/leave/`, body);
  }

  joinCompany(join_code: string): Observable<Me> {
    return this.http.post<Me>(`${API_URL}/me/join/`, { join_code });
  }

  createCompany(name: string): Observable<Me> {
    return this.http.post<Me>(`${API_URL}/companies/`, { name });
  }
}
