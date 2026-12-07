import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService, Department, Project, Skill, TaskItem, TaskStatus } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { TASK_DAY_OPTIONS, TASK_WINDOW_OPTIONS, errorText, taskDayLabel, taskWindowLabel } from '../../core/models';
import { ManageSkillsModalComponent } from '../shared/manage-skills-modal.component';
import { SkillSelectorComponent } from '../shared/skill-selector.component';

const STATUS_LABEL: Record<TaskStatus, string> = { todo: 'To do', in_progress: 'In progress', done: 'Done' };

@Component({
  selector: 'app-projects',
  standalone: true,
  imports: [FormsModule, SkillSelectorComponent, ManageSkillsModalComponent],
  template: `
    <div class="max-w-4xl mx-auto">
      <div class="flex flex-wrap items-center gap-3 mb-1">
        <h1 class="text-2xl font-bold text-slate-900 flex-1">Projects</h1>
        @if (isStaff()) {
          <button type="button" (click)="manageSkillsOpen.set(true)" class="h-10 px-4 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium rounded-md cursor-pointer" data-testid="projects-manage-skills-btn">Manage Skills</button>
          <button type="button" (click)="openProjectForm(null)" class="h-10 px-4 bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold rounded-md cursor-pointer" data-testid="new-project">New project</button>
        }
      </div>
      <p class="text-sm text-slate-500 mb-4">
        {{ isStaff() ? 'Create projects, add tasks and assign people.' : 'Projects for your department and the company. Tasks assigned to you are highlighted.' }}
      </p>
      @if (error()) { <div class="mb-3 p-2.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-md text-sm" data-testid="project-error">{{ error() }}</div> }

      <!-- Project Create / Edit Popup Modal -->
      @if (formOpen()) {
        <div class="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4" (click)="closeProjectForm()" (keydown.escape)="closeProjectForm()">
          <div class="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6" (click)="$event.stopPropagation()" role="dialog" [attr.aria-label]="editingId ? 'Edit project' : 'New project'" data-testid="project-modal">
            <form (ngSubmit)="saveProject()" class="space-y-4" data-testid="project-form">
              <div class="flex items-center justify-between pb-3 border-b border-slate-100">
                <h2 class="text-lg font-bold text-slate-900">{{ editingId ? 'Edit Project' : 'New Project' }}</h2>
                <button type="button" (click)="closeProjectForm()" class="text-2xl leading-none text-slate-400 hover:text-slate-700 cursor-pointer" aria-label="Close">&times;</button>
              </div>
              @if (projectModalError()) {
                <div class="p-2.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-md text-sm" data-testid="project-modal-error">{{ projectModalError() }}</div>
              }
              <div class="grid sm:grid-cols-3 gap-3">
                <div class="sm:col-span-3"><label for="pname" class="block text-xs font-bold text-slate-600 mb-1">Name</label>
                  <input id="pname" name="pname" maxlength="255" [(ngModel)]="pName" class="w-full h-10 border border-slate-300 rounded-md px-3 text-sm" data-testid="project-name" /></div>
                <div><label for="pdept" class="block text-xs font-bold text-slate-600 mb-1">Belongs to</label>
                  <select id="pdept" name="pdept" [(ngModel)]="pDept" class="w-full h-10 border border-slate-300 rounded-md px-2 text-sm" data-testid="project-dept">
                    @if (isCeo()) { <option [ngValue]="null">Whole company</option> }
                    @for (d of myDepartments(); track d.id) { <option [ngValue]="d.id">{{ d.name }}</option> }
                  </select></div>
                <div><label for="pprio" class="block text-xs font-bold text-slate-600 mb-1">Priority</label>
                  <select id="pprio" name="pprio" [(ngModel)]="pPriority" class="w-full h-10 border border-slate-300 rounded-md px-2 text-sm">
                    <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
                  </select></div>
                <div class="flex items-end"><label class="flex items-center gap-2 text-sm h-10"><input type="checkbox" name="pactive" [(ngModel)]="pActive" /> Active</label></div>
                <div class="sm:col-span-3"><label for="pdesc" class="block text-xs font-bold text-slate-600 mb-1">Description (optional)</label>
                  <textarea id="pdesc" name="pdesc" rows="2" [(ngModel)]="pDesc" class="w-full border border-slate-300 rounded-md px-3 py-2 text-sm"></textarea></div>
              </div>
              <div class="pt-3 border-t border-slate-100 flex justify-end gap-2">
                <button type="button" (click)="closeProjectForm()" [disabled]="isSavingProject()" class="h-10 px-4 border border-slate-300 text-sm font-semibold rounded-md cursor-pointer">Cancel</button>
                <button type="submit" [disabled]="isSavingProject()" class="h-10 px-4 bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-sm font-semibold rounded-md cursor-pointer" data-testid="save-project">{{ isSavingProject() ? 'Saving…' : 'Save project' }}</button>
              </div>
            </form>
          </div>
        </div>
      }

      @if (loaded() && mine().length) {
        <div class="bg-brand-50 border border-brand-200 rounded-xl p-4 mb-5" data-testid="my-tasks">
          <h2 class="font-bold text-brand-900 mb-2">Assigned to you</h2>
          <ul class="space-y-1.5">
            @for (row of mine(); track row.t.id) {
              <li class="text-sm flex flex-wrap items-center gap-2" data-testid="my-task">
                <span class="font-semibold text-slate-800">{{ row.t.name }}</span>
                <span class="text-slate-500">· {{ row.p.name }}{{ row.t.due_date ? ' · due ' + row.t.due_date : '' }}</span>
                <span [class]="chip(row.t.status || 'todo')">{{ label(row.t.status || 'todo') }}</span>
              </li>
            }
          </ul>
        </div>
      }

      <!-- Project Search & Filter Bar -->
      <div class="bg-white p-4 rounded-xl border border-slate-200 shadow-sm mb-5 flex flex-col sm:flex-row gap-3" data-testid="project-search-bar">
        <input
          type="text"
          [ngModel]="searchQuery()"
          (ngModelChange)="searchQuery.set($event)"
          name="projectSearch"
          placeholder="Search projects by name, department, task, or skill..."
          class="h-10 flex-1 border border-slate-300 rounded-lg px-3 text-sm bg-white focus:outline-none focus:ring-1 focus:ring-brand-500"
          data-testid="project-search" />
        <select
          [ngModel]="priorityFilter()"
          (ngModelChange)="priorityFilter.set($event)"
          name="projectPriorityFilter"
          class="h-10 sm:w-44 border border-slate-300 rounded-lg px-2.5 text-sm bg-white focus:outline-none focus:ring-1 focus:ring-brand-500"
          data-testid="project-priority-filter">
          <option value="all">All Priorities</option>
          <option value="high">High Priority</option>
          <option value="medium">Medium Priority</option>
          <option value="low">Low Priority</option>
        </select>
        @if (hasActiveFilters()) {
          <button
            type="button"
            (click)="clearFilters()"
            class="h-10 px-4 border border-slate-200 hover:bg-slate-100 text-slate-600 rounded-lg text-sm font-medium transition cursor-pointer"
            data-testid="clear-project-filters">
            Clear
          </button>
        }
      </div>

      <div class="space-y-3">
        @for (p of filteredProjects(); track p.id) {
          <div class="bg-white rounded-xl border border-slate-200 shadow-sm" data-testid="project">
            <div class="p-4 flex flex-wrap items-center gap-3">
              <button type="button" (click)="toggle(p.id)" class="flex-1 min-w-[220px] text-left cursor-pointer" [attr.aria-expanded]="open().has(p.id)" data-testid="project-toggle">
                <div class="font-bold text-slate-900" data-testid="project-title">{{ p.name }}</div>
                <div class="text-xs text-slate-500">{{ p.department_name || 'Whole company' }} · {{ p.priority }} priority{{ p.is_active ? '' : ' · inactive' }}</div>
              </button>
              <div class="w-40">
                <div class="text-xs text-slate-500 mb-1" data-testid="project-progress">{{ p.task_counts.done || 0 }} of {{ p.task_counts.total || 0 }} done</div>
                <div class="h-2 bg-slate-100 rounded-full overflow-hidden"><div class="h-full bg-brand-500" [style.width.%]="pct(p)"></div></div>
              </div>
              @if (p.can_edit) {
                <button type="button" (click)="openProjectForm(p)" class="text-xs font-semibold text-slate-600 hover:underline cursor-pointer" data-testid="edit-project">Edit</button>
                <button type="button" (click)="removeProject(p)" class="text-xs font-semibold text-rose-600 hover:underline cursor-pointer" data-testid="delete-project">Delete</button>
              }
            </div>
            @if (open().has(p.id)) {
              <div class="border-t border-slate-100 p-4">
                @if (p.description) { <p class="text-sm text-slate-600 mb-3 whitespace-pre-line">{{ p.description }}</p> }
                <div class="space-y-2">
                  @for (t of (p.tasks || []); track t.id) {
                    <div class="rounded-lg border p-3" [class]="t.assigned_to_me ? 'border-brand-300 bg-brand-50' : 'border-slate-200'" [attr.data-mine]="t.assigned_to_me" data-testid="project-task">
                      <div class="flex flex-wrap items-center gap-2">
                        <span class="font-semibold text-sm text-slate-800" data-testid="task-title">{{ t.name }}</span>
                        @if (t.assigned_to_me) { <span class="px-2 py-0.5 rounded-full text-xs font-semibold bg-brand-600 text-white" data-testid="assigned-badge">Assigned to you</span> }
                        <span class="text-xs text-slate-500 capitalize">{{ t.priority }} priority</span>
                        <span class="text-xs text-slate-500">· {{ t.due_date ? 'due ' + t.due_date : 'no due date' }}</span>
                        <span class="flex-1"></span>
                        @if (t.assigned_to_me && !p.can_edit) {
                          <select [ngModel]="t.status || 'todo'" (ngModelChange)="setStatus(t, $event)" class="h-8 border border-slate-300 rounded-md px-2 text-xs bg-white" aria-label="Status" data-testid="my-status-select">
                            @for (s of statuses; track s) { <option [value]="s">{{ label(s) }}</option> }
                          </select>
                        } @else {
                          <span [class]="chip(t.status || 'todo')" data-testid="task-status">{{ label(t.status || 'todo') }}</span>
                        }
                        @if (p.can_edit) {
                          <button type="button" (click)="openTaskForm(p, t)" class="text-xs font-semibold text-slate-600 hover:underline cursor-pointer" data-testid="edit-task">Edit</button>
                          <button type="button" (click)="removeTask(t)" class="text-xs font-semibold text-rose-600 hover:underline cursor-pointer" data-testid="delete-task">Delete</button>
                        }
                      </div>
                      @if (t.description) { <p class="text-xs text-slate-600 mt-1 whitespace-pre-line">{{ t.description }}</p> }
                      @if (t.skills_names && t.skills_names.length > 0) {
                        <div class="flex flex-wrap items-center gap-1 mt-1.5" [attr.data-testid]="'project-task-skills-' + t.id">
                          <span class="text-[11px] font-semibold text-slate-500">Required skills:</span>
                          @for (sk of t.skills_names; track sk) {
                            <span class="px-2 py-0.5 rounded-full text-[11px] font-medium bg-indigo-50 border border-indigo-200 text-indigo-800">{{ sk }}</span>
                          }
                        </div>
                      }
                      @if (p.can_edit) {
                        <div class="text-xs text-slate-500 mt-1 flex flex-wrap gap-x-4 gap-y-0.5" data-testid="assignee">
                          <span>Assigned: {{ t.employee_name || 'unassigned' }}</span>
                          <span data-testid="project-task-preferred">Preferred: {{ prefDayLabel(t.preferred_day) }} · {{ prefWindowLabel(t.preferred_window) }}</span>
                        </div>
                      }
                    </div>
                  } @empty {
                    <div class="text-sm text-slate-500">No tasks yet.</div>
                  }
                </div>
                @if (p.can_edit) {
                  <button type="button" (click)="openTaskForm(p, null)" class="mt-3 h-9 px-3 border border-brand-600 text-brand-700 hover:bg-brand-50 text-sm font-semibold rounded-md cursor-pointer" data-testid="add-task">Add task</button>
                }
              </div>
            }
          </div>
        } @empty {
          @if (loaded()) {
            <div class="bg-white rounded-xl border border-slate-200 p-8 text-center text-slate-500 text-sm" data-testid="no-projects">
              @if (hasActiveFilters()) {
                No projects match your current search or filter.
              } @else {
                {{ isStaff() ? 'No projects yet. Create one to get started.' : 'There are no projects for you to see right now.' }}
              }
            </div>
          }
        }
      </div>

      <!-- Project Task Create / Edit Popup Modal -->
      @if (activeTaskProject; as p) {
        <div class="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4" (click)="closeTaskForm()" (keydown.escape)="closeTaskForm()">
          <div class="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden" (click)="$event.stopPropagation()" role="dialog" [attr.aria-label]="taskEditing ? 'Edit Task' : 'Add Task'" data-testid="project-task-modal">
            <form (ngSubmit)="saveTask(p)" class="flex flex-col min-h-0 max-h-[90vh]" data-testid="task-form">
              <div class="flex items-center justify-between px-6 py-4 border-b border-slate-100 shrink-0">
                <div>
                  <h2 class="text-lg font-bold text-slate-900">{{ taskEditing ? 'Edit Task' : 'Add Task' }}</h2>
                  <p class="text-xs text-slate-500">Project: {{ p.name }}</p>
                </div>
                <button type="button" (click)="closeTaskForm()" class="text-2xl leading-none text-slate-400 hover:text-slate-700 cursor-pointer" aria-label="Close">&times;</button>
              </div>
              <div class="p-6 space-y-4 overflow-y-auto flex-1 min-h-0">
              @if (taskModalError()) {
                <div class="p-2.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-md text-sm" data-testid="project-task-modal-error">{{ taskModalError() }}</div>
              }
              <div class="grid sm:grid-cols-3 gap-3">
                <div class="sm:col-span-2"><label for="tname" class="block text-xs font-bold text-slate-600 mb-1">Task name</label>
                  <input id="tname" name="tname" maxlength="255" [(ngModel)]="tName" class="w-full h-10 border border-slate-300 rounded-md px-3 text-sm bg-white" data-testid="task-title-input" /></div>
                <div><label for="tdue" class="block text-xs font-bold text-slate-600 mb-1">Due date</label>
                  <input id="tdue" name="tdue" type="date" [(ngModel)]="tDue" class="w-full h-10 border border-slate-300 rounded-md px-2 text-sm bg-white" data-testid="task-due" /></div>
                <div class="sm:col-span-3"><label for="tdesc" class="block text-xs font-bold text-slate-600 mb-1">Description (optional)</label>
                  <textarea id="tdesc" name="tdesc" rows="2" [(ngModel)]="tDesc" class="w-full border border-slate-300 rounded-md px-3 py-2 text-sm bg-white"></textarea></div>
                <div><label for="tprio" class="block text-xs font-bold text-slate-600 mb-1">Priority</label>
                  <select id="tprio" name="tprio" [(ngModel)]="tPriority" class="w-full h-10 border border-slate-300 rounded-md px-2 text-sm bg-white">
                    <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
                  </select></div>
                <div><label for="tstatus" class="block text-xs font-bold text-slate-600 mb-1">Status</label>
                  <select id="tstatus" name="tstatus" [(ngModel)]="tStatus" class="w-full h-10 border border-slate-300 rounded-md px-2 text-sm bg-white">
                    @for (s of statuses; track s) { <option [value]="s">{{ label(s) }}</option> }
                  </select></div>
                <div><label for="tdept" class="block text-xs font-bold text-slate-600 mb-1">Department</label>
                  <select id="tdept" name="tdept" [(ngModel)]="tDepartmentId" class="w-full h-10 border border-slate-300 rounded-md px-2 text-sm bg-white" data-testid="project-task-dept">
                    <option [ngValue]="null">General</option>
                    @for (d of departments(); track d.id) {
                      <option [ngValue]="d.id">{{ d.name }}</option>
                    }
                  </select></div>
                <div><label for="temp" class="block text-xs font-bold text-slate-600 mb-1">Assign to</label>
                  <select id="temp" name="temp" [(ngModel)]="tEmployeeId" class="w-full h-10 border border-slate-300 rounded-md px-2 text-sm bg-white" data-testid="task-assignee-select">
                    <option [ngValue]="null">Unassigned</option>
                    @for (person of people(); track person.id) {
                      <option [ngValue]="person.id">{{ person.name }}</option>
                    }
                  </select></div>
                <div><label for="tprefday" class="block text-xs font-bold text-slate-600 mb-1">Preferred Day</label>
                  <select id="tprefday" name="tprefday" [(ngModel)]="tPreferredDay" class="w-full h-10 border border-slate-300 rounded-md px-2 text-sm bg-white" data-testid="project-task-preferred-day">
                    @for (opt of dayOptions; track opt.label) {
                      <option [ngValue]="opt.value">{{ opt.label }}</option>
                    }
                  </select></div>
                <div><label for="tprefwin" class="block text-xs font-bold text-slate-600 mb-1">Preferred Time</label>
                  <select id="tprefwin" name="tprefwin" [(ngModel)]="tPreferredWindow" class="w-full h-10 border border-slate-300 rounded-md px-2 text-sm bg-white" data-testid="project-task-preferred-window">
                    @for (opt of windowOptions; track opt.value) {
                      <option [value]="opt.value">{{ opt.label }}</option>
                    }
                  </select></div>
                <div class="sm:col-span-3 pt-1">
                  <app-skill-selector
                    label="Required Skills"
                    emptyText="No company skills yet. Add one below."
                    [skills]="skills()"
                    [selectedIds]="tSkillIds"
                    (selectedIdsChange)="tSkillIds = $event"
                    (skillCreated)="onSkillCreated($event)" />
                </div>
              </div>
              </div>
              <div class="px-6 py-4 border-t border-slate-100 bg-slate-50 flex justify-end gap-2 shrink-0">
                <button type="button" (click)="closeTaskForm()" [disabled]="isSavingTask()" class="h-10 px-4 border border-slate-300 text-sm font-semibold rounded-md cursor-pointer">Cancel</button>
                <button type="submit" [disabled]="isSavingTask()" class="h-10 px-4 bg-brand-600 hover:bg-brand-700 disabled:opacity-50 text-white text-sm font-semibold rounded-md cursor-pointer" data-testid="save-task">{{ isSavingTask() ? 'Saving…' : (taskEditing ? 'Save Changes' : 'Save task') }}</button>
              </div>
            </form>
          </div>
        </div>
      }

      <app-manage-skills-modal
        [open]="manageSkillsOpen()"
        [skills]="skills()"
        (closed)="manageSkillsOpen.set(false)"
        (skillsChanged)="onSkillsChanged()" />
    </div>`
})
export class ProjectsComponent {
  private api = inject(ApiService);
  private auth = inject(AuthService);

  statuses: TaskStatus[] = ['todo', 'in_progress', 'done'];
  readonly dayOptions = TASK_DAY_OPTIONS;
  readonly windowOptions = TASK_WINDOW_OPTIONS;
  readonly prefDayLabel = taskDayLabel;
  readonly prefWindowLabel = taskWindowLabel;
  isStaff = computed(() => this.auth.role === 'ceo' || this.auth.role === 'manager');
  isCeo = computed(() => this.auth.role === 'ceo');
  projects = signal<Project[]>([]);
  searchQuery = signal('');
  priorityFilter = signal<'all' | Project['priority']>('all');
  hasActiveFilters = computed(() => this.searchQuery().trim().length > 0 || this.priorityFilter() !== 'all');
  filteredProjects = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const prio = this.priorityFilter();
    return this.projects().filter(p => {
      if (prio !== 'all' && p.priority !== prio) { return false; }
      if (!q) { return true; }
      const dept = (p.department_name || 'whole company').toLowerCase();
      if (
        p.name.toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q) ||
        dept.includes(q)
      ) {
        return true;
      }
      return (p.tasks || []).some(t =>
        t.name.toLowerCase().includes(q) ||
        (t.description || '').toLowerCase().includes(q) ||
        (t.employee_name || '').toLowerCase().includes(q) ||
        (t.skills_names || []).some(s => s.toLowerCase().includes(q))
      );
    });
  });
  skills = signal<Skill[]>([]);
  manageSkillsOpen = signal(false);
  loaded = signal(false);
  error = signal('');
  open = signal<Set<number>>(new Set());
  departments = signal<Department[]>([]);
  myDepartments = computed(() => {
    const managed = new Set((this.auth.me()?.profile?.managed_departments ?? []).map(d => d.id));
    return this.departments().filter(d => this.isCeo() || managed.has(d.id));
  });
  mine = computed(() => this.projects().flatMap(p => (p.tasks || []).filter(t => t.assigned_to_me).map(t => ({ p, t }))));

  // project form
  formOpen = signal(false);
  isSavingProject = signal(false);
  projectModalError = signal('');
  editingId: number | null = null;
  pName = ''; pDesc = ''; pDept: number | null = null; pPriority = 'medium'; pActive = true;

  // task form
  activeTaskProject: Project | null = null;
  taskEditing: number | null = null;
  isSavingTask = signal(false);
  taskModalError = signal('');
  tName = ''; tDesc = ''; tDue = ''; tPriority: TaskItem['priority'] = 'medium'; tStatus: TaskStatus = 'todo';
  tPreferredDay: number | null = null;
  tPreferredWindow = 'flexible';
  tEmployeeId: number | null = null;
  tDepartmentId: number | null = null;
  tSkillIds: number[] = [];
  people = signal<{ id: number; name: string }[]>([]);

  constructor() {
    this.reload();
    if (this.isStaff()) {
      this.api.departments().subscribe(d => this.departments.set(d));
      this.loadSkills();
    }
  }

  loadSkills(): void {
    this.api.skills().subscribe({ next: list => this.skills.set(list || []), error: () => {} });
  }

  onSkillCreated(skill: Skill): void {
    this.skills.update(list => list.some(s => s.id === skill.id) ? list : [...list, skill].sort((a, b) => a.name.localeCompare(b.name)));
  }

  onSkillsChanged(): void {
    this.loadSkills();
    this.reload();
  }

  clearFilters(): void {
    this.searchQuery.set('');
    this.priorityFilter.set('all');
  }

  reload(): void {
    this.api.projects().subscribe({
      next: list => { this.projects.set(list); this.loaded.set(true); },
      error: err => { this.error.set(errorText(err)); this.loaded.set(true); }
    });
  }

  label(s: TaskStatus): string { return STATUS_LABEL[s] || 'To do'; }
  pct(p: Project): number { return p.task_counts?.total ? Math.round(100 * (p.task_counts.done || 0) / p.task_counts.total) : 0; }
  chip(s: TaskStatus): string {
    return 'px-2 py-0.5 rounded-full text-xs font-semibold ' + (s === 'done' ? 'bg-brand-100 text-brand-800' : s === 'in_progress' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-700');
  }
  toggle(id: number): void {
    const next = new Set(this.open());
    if (!next.delete(id)) { next.add(id); }
    this.open.set(next);
  }

  openProjectForm(p: Project | null): void {
    this.projectModalError.set('');
    this.editingId = p?.id ?? null;
    this.pName = p?.name ?? ''; this.pDesc = p?.description ?? ''; this.pPriority = p?.priority ?? 'medium'; this.pActive = p?.is_active ?? true;
    this.pDept = p ? p.department : (this.isCeo() ? null : this.myDepartments()[0]?.id ?? null);
    this.formOpen.set(true);
  }

  closeProjectForm(): void {
    if (this.isSavingProject()) { return; }
    this.formOpen.set(false);
    this.projectModalError.set('');
  }

  saveProject(): void {
    if (!this.pName.trim()) { this.projectModalError.set('Give the project a name.'); return; }
    this.isSavingProject.set(true);
    this.projectModalError.set('');
    const company = this.auth.me()?.profile?.company.id;
    const body = { name: this.pName.trim(), description: this.pDesc, department: this.pDept, priority: this.pPriority as Project['priority'], is_active: this.pActive, ...(this.editingId ? {} : { company }) };
    this.api.saveProject(this.editingId, body).subscribe({
      next: () => { this.isSavingProject.set(false); this.formOpen.set(false); this.projectModalError.set(''); this.reload(); },
      error: err => { this.isSavingProject.set(false); this.projectModalError.set(errorText(err)); }
    });
  }

  removeProject(p: Project): void {
    if (!confirm(`Delete "${p.name}"?`)) { return; }
    this.api.deleteProject(p.id).subscribe({ next: () => this.reload(), error: err => this.error.set(errorText(err)) });
  }

  openTaskForm(p: Project, t: TaskItem | null): void {
    this.taskModalError.set('');
    this.activeTaskProject = p;
    this.taskEditing = t?.id ?? null;
    this.tName = t?.name ?? '';
    this.tDesc = t?.description ?? '';
    this.tDue = t?.due_date ?? '';
    this.tPriority = t?.priority ?? 'medium';
    this.tStatus = t?.status ?? 'todo';
    this.tPreferredDay = t?.preferred_day ?? null;
    this.tPreferredWindow = t?.preferred_window || 'flexible';
    this.tEmployeeId = t?.employee ?? null;
    this.tDepartmentId = t ? (t.department ?? p.department) : p.department;
    this.tSkillIds = [...(t?.skills || [])];
    this.people.set([]);
    this.api.projectPeople(null).subscribe({
      next: list => this.people.set(list),
      error: err => this.taskModalError.set(errorText(err, 'Failed to load assignable people.'))
    });
  }

  closeTaskForm(): void {
    if (this.isSavingTask()) { return; }
    this.activeTaskProject = null;
    this.taskEditing = null;
    this.taskModalError.set('');
  }

  saveTask(p: Project): void {
    if (!this.tName.trim()) { this.taskModalError.set('Give the task a name.'); return; }
    this.isSavingTask.set(true);
    this.taskModalError.set('');
    const body: Partial<TaskItem> = {
      name: this.tName.trim(),
      description: this.tDesc,
      due_date: this.tDue || null,
      priority: this.tPriority,
      status: this.tStatus,
      preferred_day: this.tPreferredDay,
      preferred_window: this.tPreferredWindow,
      employee: this.tEmployeeId,
      department: this.tDepartmentId,
      project: p.id,
      skills: this.tSkillIds
    };
    const call$ = this.taskEditing
      ? this.api.updateTask(this.taskEditing, body)
      : this.api.createTask({ ...body, company: p.company });
    call$.subscribe({
      next: () => {
        this.isSavingTask.set(false);
        this.activeTaskProject = null;
        this.taskEditing = null;
        this.taskModalError.set('');
        this.reload();
      },
      error: err => {
        this.isSavingTask.set(false);
        this.taskModalError.set(errorText(err));
      }
    });
  }

  removeTask(t: TaskItem): void {
    this.api.deleteTask(t.id).subscribe({ next: () => this.reload(), error: err => this.error.set(errorText(err)) });
  }

  setStatus(t: TaskItem, status: TaskStatus): void {
    this.api.updateTask(t.id, { status }).subscribe({ next: () => this.reload(), error: err => { this.error.set(errorText(err)); this.reload(); } });
  }
}
