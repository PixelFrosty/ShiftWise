from django.contrib.auth.models import AbstractUser
from django.core.exceptions import ValidationError
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models


class User(AbstractUser):
    email = models.EmailField(unique=True, null=False, blank=False)
    username = models.CharField(max_length=30)
    first_name = models.CharField(max_length=20)
    last_name = models.CharField(max_length=20)
    date_of_birth = models.DateField(auto_now=False)
    date_created = models.DateTimeField(auto_now_add=True)
    date_modified = models.DateTimeField(auto_now=True)

    USERNAME_FIELD = 'email'
    REQUIRED_FIELDS = ['username', 'first_name', 'last_name', 'date_of_birth']

    def __str__(self):
        return self.email

    @property
    def employee_profile(self):
        """Backwards compatibility helper: returns the first employee profile if one exists."""
        return self.employee_profiles.first()

    def create_user(self, email, username, first_name, last_name, date_of_birth, password):
        User.objects.create_user(username, email, password, first_name, last_name, date_of_birth)


class Company(models.Model):
    name = models.CharField(max_length=255)
    created_at = models.DateTimeField(auto_now_add=True)
    modified_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = 'companies'

    def __str__(self):
        return self.name


class Department(models.Model):
    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name='departments')
    name = models.CharField(max_length=255)
    created_at = models.DateTimeField(auto_now_add=True)
    modified_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f'{self.name} ({self.company})'


class EmployeeProfile(models.Model):
    class Role(models.TextChoices):
        CEO = 'ceo', 'CEO'
        MANAGER = 'manager', 'Manager'
        EMPLOYEE = 'employee', 'Employee'

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='employee_profiles')
    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name='employees')
    department = models.ForeignKey(Department, on_delete=models.PROTECT, related_name='employees')
    role = models.CharField(max_length=10, choices=Role.choices, default=Role.EMPLOYEE)
    position = models.CharField(max_length=255, blank=True)
    productivity_score = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True)
    pay_rate = models.DecimalField(max_digits=8, decimal_places=2, null=True, blank=True)
    max_weekly_hours = models.DecimalField(max_digits=4, decimal_places=1, default=40.0, validators=[MinValueValidator(0.0)])
    unavailable_days = models.JSONField(default=list, blank=True)
    skills = models.ManyToManyField('Skill', blank=True, related_name='employees')
    created_at = models.DateTimeField(auto_now_add=True)
    modified_at = models.DateTimeField(auto_now=True)

    def clean(self):
        super().clean()
        if self.pk:
            orig_company_id = EmployeeProfile.objects.filter(pk=self.pk).values_list('company_id', flat=True).first()
            if orig_company_id is not None and self.company_id and orig_company_id != self.company_id:
                raise ValidationError(
                    {'company': 'Company cannot be changed once assigned. Create a new employee profile instead.'}
                )
        if self.company_id and self.department_id:
            if self.department.company_id != self.company_id:
                raise ValidationError({'department': 'Department does not belong to the selected company.'})

    def save(self, *args, **kwargs):
        self.clean()
        super().save(*args, **kwargs)

    def __str__(self):
        return self.user.get_full_name() or self.user.email


class Schedule(models.Model):
    """One scheduled work block for one employee on one day."""

    class Status(models.TextChoices):
        SCHEDULED = 'scheduled', 'Scheduled'
        COMPLETED = 'completed', 'Completed'
        CANCELLED = 'cancelled', 'Cancelled'

    company = models.ForeignKey(Company, on_delete=models.CASCADE, null=True, blank=True, related_name='schedules')
    department = models.ForeignKey(Department, on_delete=models.CASCADE, null=True, blank=True, related_name='schedules')
    task_name = models.CharField(max_length=255)
    task = models.ForeignKey('Task', on_delete=models.SET_NULL, null=True, blank=True, related_name='schedules')
    employee = models.ForeignKey(EmployeeProfile, on_delete=models.SET_NULL, null=True, blank=True, related_name='schedules')
    shift_date = models.DateField()
    start_time = models.TimeField()
    end_time = models.TimeField()
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.SCHEDULED)
    notes = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    modified_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['shift_date', 'start_time', 'id']

    def save(self, *args, **kwargs):
        if self.task:
            if getattr(self.task, 'company_id', None):
                self.company = self.task.company
            if getattr(self.task, 'department_id', None):
                self.department = self.task.department
            if not self.task_name:
                self.task_name = self.task.name
        if not self.company_id and self.department and getattr(self.department, 'company_id', None):
            self.company = self.department.company
        super().save(*args, **kwargs)

    def __str__(self):
        emp = self.employee if self.employee else 'Unassigned'
        return f'{self.task_name}: {emp} {self.shift_date} {self.start_time}-{self.end_time}'


class CompatibilityScore(models.Model):
    """
    "Compatibility Scoring" in the team diagram: how well two employees work together.
    One row per unordered pair. The lower employee id is always stored in `employee_a`, so
    (3, 1) and (1, 3) are the same row. Pairs nobody has rated simply have no row.
    """
    MIN_SCORE = 0
    MAX_SCORE = 10

    employee_a = models.ForeignKey(EmployeeProfile, on_delete=models.CASCADE, related_name='compatibility_as_a')
    employee_b = models.ForeignKey(EmployeeProfile, on_delete=models.CASCADE, related_name='compatibility_as_b')
    score = models.DecimalField(max_digits=4, decimal_places=2,
                                validators=[MinValueValidator(MIN_SCORE), MaxValueValidator(MAX_SCORE)])
    rated_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True,
                                 related_name='compatibility_ratings')

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=['employee_a', 'employee_b'], name='unique_compatibility_pair'),
            models.CheckConstraint(condition=models.Q(employee_a__lt=models.F('employee_b')),
                                   name='compatibility_pair_ordered'),
        ]
        ordering = ['employee_a_id', 'employee_b_id']

    def save(self, *args, **kwargs):
        if self.employee_a_id and self.employee_b_id and self.employee_a_id > self.employee_b_id:
            self.employee_a, self.employee_b = self.employee_b, self.employee_a
        super().save(*args, **kwargs)

    def __str__(self):
        return f'{self.employee_a} + {self.employee_b}: {self.score}'


class AvailabilitySlot(models.Model):
    """When an employee is available to work, as a recurring weekly slot (day of week + times)."""

    class Day(models.IntegerChoices):
        MONDAY = 0, 'Monday'
        TUESDAY = 1, 'Tuesday'
        WEDNESDAY = 2, 'Wednesday'
        THURSDAY = 3, 'Thursday'
        FRIDAY = 4, 'Friday'
        SATURDAY = 5, 'Saturday'
        SUNDAY = 6, 'Sunday'

    employee = models.ForeignKey(EmployeeProfile, on_delete=models.CASCADE, related_name='availability_slots')
    day_of_week = models.SmallIntegerField(choices=Day.choices)
    start_time = models.TimeField()
    end_time = models.TimeField()

    class Meta:
        ordering = ['employee_id', 'day_of_week', 'start_time']

    def __str__(self):
        return f'{self.employee} {self.get_day_of_week_display()} {self.start_time}-{self.end_time}'


class TimeOffRequest(models.Model):
    class Status(models.TextChoices):
        PENDING = 'pending', 'Pending'
        APPROVED = 'approved', 'Approved'
        DENIED = 'denied', 'Denied'

    employee = models.ForeignKey(EmployeeProfile, on_delete=models.CASCADE, related_name='time_off_requests')
    start_date = models.DateField()
    end_date = models.DateField()
    reason = models.TextField(blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)
    requested_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['start_date', 'id']

    def __str__(self):
        return f'{self.employee} off {self.start_date} to {self.end_date} ({self.status})'


class Project(models.Model):
    class Priority(models.TextChoices):
        LOW = 'low', 'Low'
        MEDIUM = 'medium', 'Medium'
        HIGH = 'high', 'High'

    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name='projects')
    department = models.ForeignKey(Department, on_delete=models.SET_NULL, null=True, blank=True,
                                   related_name='projects')
    name = models.CharField(max_length=255)
    description = models.TextField(blank=True)
    priority = models.CharField(max_length=10, choices=Priority.choices, default=Priority.MEDIUM)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    modified_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['name', 'id']

    def __str__(self):
        return self.name


class Skill(models.Model):
    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name='skills')
    name = models.CharField(max_length=255)
    description = models.TextField(blank=True)

    def __str__(self):
        return self.name


Skills = Skill


class Task(models.Model):
    class Status(models.TextChoices):
        TODO = 'todo', 'To Do'
        IN_PROGRESS = 'in_progress', 'In Progress'
        DONE = 'done', 'Done'

    class PreferredWindow(models.TextChoices):
        FLEXIBLE = 'flexible', 'Flexible'
        BEGINNING_OF_DAY = 'beginning_of_day', 'Beginning of Day'
        MID_DAY = 'mid_day', 'Mid-Day'
        END_OF_DAY = 'end_of_day', 'End of Day'
        OPEN_TO_CLOSE = 'open_to_close', 'Open to Close'

    class Day(models.IntegerChoices):
        MONDAY = 0, 'Monday'
        TUESDAY = 1, 'Tuesday'
        WEDNESDAY = 2, 'Wednesday'
        THURSDAY = 3, 'Thursday'
        FRIDAY = 4, 'Friday'
        SATURDAY = 5, 'Saturday'
        SUNDAY = 6, 'Sunday'

    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name='tasks')
    name = models.CharField(max_length=255)
    description = models.TextField(blank=True)
    priority = models.CharField(max_length=10, choices=Project.Priority.choices, default=Project.Priority.MEDIUM)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.TODO)
    due_date = models.DateField(null=True, blank=True)
    preferred_window = models.CharField(max_length=20, choices=PreferredWindow.choices,
                                         default=PreferredWindow.FLEXIBLE)
    preferred_day = models.SmallIntegerField(choices=Day.choices, null=True, blank=True, default=None)
    is_recurring = models.BooleanField(default=False)
    required_people = models.PositiveIntegerField(default=1, validators=[MinValueValidator(1)])
    duration_hours = models.DecimalField(max_digits=4, decimal_places=2, default=1.0, validators=[MinValueValidator(0.25)])
    skills = models.ManyToManyField(Skill, blank=True, related_name='tasks')
    project = models.ForeignKey(Project, on_delete=models.SET_NULL, null=True, blank=True, related_name='tasks')
    department = models.ForeignKey(Department, on_delete=models.SET_NULL, null=True, blank=True, related_name='tasks')
    employee = models.ForeignKey(EmployeeProfile, on_delete=models.SET_NULL, null=True, blank=True, related_name='tasks')

    def __str__(self):
        return self.name


Tasks = Task


class CompanyHours(models.Model):
    DAY_FIELDS = (
        (0, 'monday', 'Monday'),
        (1, 'tuesday', 'Tuesday'),
        (2, 'wednesday', 'Wednesday'),
        (3, 'thursday', 'Thursday'),
        (4, 'friday', 'Friday'),
        (5, 'saturday', 'Saturday'),
        (6, 'sunday', 'Sunday'),
    )

    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name='company_hours')
    monday_start = models.TimeField(null=True, blank=True)
    monday_end = models.TimeField(null=True, blank=True)
    tuesday_start = models.TimeField(null=True, blank=True)
    tuesday_end = models.TimeField(null=True, blank=True)
    wednesday_start = models.TimeField(null=True, blank=True)
    wednesday_end = models.TimeField(null=True, blank=True)
    thursday_start = models.TimeField(null=True, blank=True)
    thursday_end = models.TimeField(null=True, blank=True)
    friday_start = models.TimeField(null=True, blank=True)
    friday_end = models.TimeField(null=True, blank=True)
    saturday_start = models.TimeField(null=True, blank=True)
    saturday_end = models.TimeField(null=True, blank=True)
    sunday_start = models.TimeField(null=True, blank=True)
    sunday_end = models.TimeField(null=True, blank=True)

    class Meta:
        verbose_name_plural = 'company hours'

    @classmethod
    def get_hours_map(cls, company):
        """Return {0..6: (start_time, end_time)} for the company, defaulting to Mon-Fri 08:00-18:00."""
        import datetime as _dt

        ch = cls.objects.filter(company=company).first() if company else None
        if not ch:
            default_start = _dt.time(8, 0)
            default_end = _dt.time(18, 0)
            return {
                0: (default_start, default_end),
                1: (default_start, default_end),
                2: (default_start, default_end),
                3: (default_start, default_end),
                4: (default_start, default_end),
                5: (None, None),
                6: (None, None),
            }
        return {
            idx: (getattr(ch, f'{prefix}_start'), getattr(ch, f'{prefix}_end'))
            for idx, prefix, _ in cls.DAY_FIELDS
        }

    @classmethod
    def serialize_company_hours(cls, company):
        """Return API-ready per-day hours list plus summary open_time/close_time span."""
        hours_map = cls.get_hours_map(company)
        days = []
        open_starts = []
        open_ends = []
        for idx, _prefix, label in cls.DAY_FIELDS:
            start_t, end_t = hours_map.get(idx, (None, None))
            is_closed = start_t is None or end_t is None or end_t <= start_t
            if is_closed:
                days.append({
                    'day_of_week': idx,
                    'day_name': label,
                    'open_time': None,
                    'close_time': None,
                    'is_closed': True,
                })
            else:
                open_starts.append(start_t)
                open_ends.append(end_t)
                days.append({
                    'day_of_week': idx,
                    'day_name': label,
                    'open_time': start_t.strftime('%H:%M:%S'),
                    'close_time': end_t.strftime('%H:%M:%S'),
                    'is_closed': False,
                })
        return {
            'open_time': min(open_starts).strftime('%H:%M:%S') if open_starts else '08:00:00',
            'close_time': max(open_ends).strftime('%H:%M:%S') if open_ends else '18:00:00',
            'hours': days,
        }

    @staticmethod
    def clamp_slots(slots, open_time, close_time):
        """Clamp (start_time, end_time) intervals to [open_time, close_time]; return non-empty intervals."""
        if open_time is None or close_time is None or close_time <= open_time:
            return []
        clamped = []
        for st, et in slots:
            eff_st = max(st, open_time)
            eff_et = min(et, close_time)
            if eff_et > eff_st:
                clamped.append((eff_st, eff_et))
        return clamped

    def __str__(self):
        return f'{self.company.name} Hours'


company_hours = CompanyHours


class SchedulePublication(models.Model):
    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name='schedule_publications')
    department = models.ForeignKey(Department, on_delete=models.CASCADE, null=True, blank=True, related_name='schedule_publications')
    week_start = models.DateField(help_text="Monday of the scheduled week")
    published = models.BooleanField(default=False)
    published_by = models.ForeignKey('User', on_delete=models.SET_NULL, null=True, blank=True, related_name='published_schedules')
    published_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = 'schedule publication'
        verbose_name_plural = 'schedule publications'
        unique_together = ('company', 'department', 'week_start')
        ordering = ['-week_start']

    def __str__(self):
        dept_str = self.department.name if self.department else 'All Departments'
        status_str = 'Published' if self.published else 'Draft'
        return f"{self.company.name} - {dept_str} - Week of {self.week_start} ({status_str})"


class JoinCode(models.Model):
    """Reusable company invite code that puts redeeming users into a pending JoinRequest queue."""
    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name='join_codes')
    code = models.CharField(max_length=20, unique=True)
    role = models.CharField(
        max_length=10,
        choices=[
            (EmployeeProfile.Role.EMPLOYEE, 'Employee'),
            (EmployeeProfile.Role.MANAGER, 'Manager'),
        ],
        default=EmployeeProfile.Role.EMPLOYEE,
    )
    is_active = models.BooleanField(default=True)
    created_by = models.ForeignKey(
        User, on_delete=models.SET_NULL, null=True, blank=True, related_name='created_join_codes'
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-is_active', '-created_at', '-id']

    def __str__(self):
        return f'{self.code} ({self.company.name} - {self.role})'


class JoinRequest(models.Model):
    """Pending request for a user who redeemed a JoinCode and awaits department placement."""
    class Status(models.TextChoices):
        PENDING = 'pending', 'Pending'
        ACCEPTED = 'accepted', 'Accepted'
        DECLINED = 'declined', 'Declined'

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name='join_requests')
    company = models.ForeignKey(Company, on_delete=models.CASCADE, related_name='join_requests')
    join_code = models.ForeignKey(
        JoinCode, on_delete=models.SET_NULL, null=True, blank=True, related_name='requests'
    )
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)
    reviewed_by = models.ForeignKey(
        User, on_delete=models.SET_NULL, null=True, blank=True, related_name='reviewed_join_requests'
    )
    created_at = models.DateTimeField(auto_now_add=True)
    resolved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-created_at', '-id']
        constraints = [
            models.UniqueConstraint(
                fields=['user', 'company'],
                condition=models.Q(status='pending'),
                name='unique_pending_join_request',
            )
        ]

    def __str__(self):
        return f'{self.user.email} -> {self.company.name} ({self.status})'


