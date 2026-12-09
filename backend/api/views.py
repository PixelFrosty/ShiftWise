# Create your views here.


from datetime import date, datetime, time, timedelta
import secrets
from django.utils import timezone
import sys
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils.dateparse import parse_date, parse_time
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from django.db.models import Count, Q
from .models import (
    AvailabilitySlot,
    Company,
    CompanyHours,
    CompatibilityScore,
    Department,
    EmployeeProfile,
    JoinCode,
    JoinRequest,
    Project,
    Schedule,
    Skill,
    Task,
    TimeOffRequest,
    User,
    SchedulePublication,
)
from .serializers import (
    AvailabilitySlotSerializer,
    AssignShiftsSerializer,
    CompatibilityScoreSerializer,
    DepartmentSerializer,
    EmployeeProfileSerializer,
    GenerateShiftsSerializer,
    JoinCodeSerializer,
    JoinRequestSerializer,
    ProjectSerializer,
    ScheduleSerializer,
    SkillSerializer,
    TaskSerializer,
    TimeOffRequestSerializer,
    UserSerializer,
)
from .services.shift_assigner import SmartShiftAssignerService
from .services.shift_generator import ShiftGeneratorService

@api_view(['GET'])
def test(request):
    data = {
        'message': 'Hello World! - This is a test API endpoint.',
    }
    return Response(data)


@api_view(['POST'])
@permission_classes([AllowAny]) # in place because settings.py restricts annonymous users from requesting too often
def sign_up(request):
    serializer = UserSerializer(data=request.data)
    if serializer.is_valid():
        serializer.save()
        return Response(serializer.data, status=status.HTTP_201_CREATED)
    return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


@api_view(['GET'])
@permission_classes([AllowAny])
def signup_check(request):
    """
    Checks if an email or username has already been taken.
    Does not disclose which one is taken to protect user privacy.
    Requires both 'email' and 'username' query parameters.
    """
    email = request.query_params.get('email')
    username = request.query_params.get('username')

    if email is not None:
        email = email.strip() if isinstance(email, str) else str(email).strip()
        if not email:
            email = None

    if username is not None:
        username = username.strip() if isinstance(username, str) else str(username).strip()
        if not username:
            username = None

    if not email or not username:
        return Response(
            {'detail': "Both 'email' and 'username' must be provided."},
            status=status.HTTP_400_BAD_REQUEST
        )

    query = Q(email__iexact=email) | Q(username__iexact=username)
    is_taken = User.objects.filter(query).exists()

    if is_taken:
        return Response(
            {
                'taken': True,
                'message': 'Email or username has already been taken.',
            },
            status=status.HTTP_409_CONFLICT
        )

    return Response(
        {
            'taken': False,
            'message': 'Email and username are available.',
        },
        status=status.HTTP_200_OK
    )

"""
expects a JSON payload with the following attributes:
{ username, email, first_name, last_name, password, date_of_birth}
date of birth should be formatted as: YYYY-MM-DD
"""


class ScheduleViewSet(viewsets.ModelViewSet):
    """
    CRUD for schedule rows (one employee, one day, one time block).
    Optional list filters: ?employee=<id> ?department=<id> ?status=<value>
                           ?shift_date=YYYY-MM-DD ?date_from=YYYY-MM-DD ?date_to=YYYY-MM-DD
    """
    serializer_class = ScheduleSerializer

    @staticmethod
    def _int(params, name):
        try:
            return int(params[name])
        except ValueError:
            raise serializers.ValidationError({name: 'Must be a whole number.'})

    @staticmethod
    def _date(params, name):
        try:
            value = parse_date(params[name])
        except ValueError:  # well-formed but impossible, e.g. 2026-13-45
            value = None
        if value is None:
            raise serializers.ValidationError({name: 'Enter a valid date in YYYY-MM-DD format.'})
        return value

    def get_queryset(self):
        qs = Schedule.objects.select_related('department', 'employee__user', 'employee__department', 'task__department')
        params = self.request.query_params
        if 'employee' in params:
            qs = qs.filter(employee_id=self._int(params, 'employee'))
        if 'department' in params:
            dept_val = params['department']
            if ',' in str(dept_val):
                dept_ids = [int(x.strip()) for x in str(dept_val).split(',') if x.strip().isdigit()]
                qs = qs.filter(Q(employee__department_id__in=dept_ids) | Q(task__department_id__in=dept_ids) | Q(department_id__in=dept_ids))
            else:
                dept_id = self._int(params, 'department')
                qs = qs.filter(Q(employee__department_id=dept_id) | Q(task__department_id=dept_id) | Q(department_id=dept_id))
        if 'status' in params:
            if params['status'] not in Schedule.Status.values:
                raise serializers.ValidationError({'status': f'Must be one of: {", ".join(Schedule.Status.values)}.'})
            qs = qs.filter(status=params['status'])
        if 'shift_date' in params:
            qs = qs.filter(shift_date=self._date(params, 'shift_date'))
        if 'date_from' in params:
            qs = qs.filter(shift_date__gte=self._date(params, 'date_from'))
        if 'date_to' in params:
            qs = qs.filter(shift_date__lte=self._date(params, 'date_to'))
        return qs

    def create(self, request, *args, **kwargs):
        employees = request.data.get('employees')
        if isinstance(employees, list):
            return self._create_entry_with_employees(request.data)
        return super().create(request, *args, **kwargs)

    def _create_entry_with_employees(self, data):
        task_id = data.get('task')
        task = Task.objects.filter(pk=task_id).first() if task_id else None
        task_name = (data.get('task_name') or (task.name if task else '')).strip()
        if not task_name:
            return Response({'task_name': ['task_name cannot be blank.']}, status=status.HTTP_400_BAD_REQUEST)

        shift_date_val = data.get('shift_date')
        if not shift_date_val:
            return Response({'shift_date': ['shift_date is required.']}, status=status.HTTP_400_BAD_REQUEST)
        shift_date = parse_date(str(shift_date_val))
        if not shift_date:
            return Response({'shift_date': ['Enter a valid date in YYYY-MM-DD format.']}, status=status.HTTP_400_BAD_REQUEST)

        start_time_val = data.get('start_time')
        end_time_val = data.get('end_time')
        if not start_time_val or not end_time_val:
            return Response({'start_time': ['start_time and end_time are required.']}, status=status.HTTP_400_BAD_REQUEST)

        start_time = parse_time(str(start_time_val)) if isinstance(start_time_val, str) else start_time_val
        end_time = parse_time(str(end_time_val)) if isinstance(end_time_val, str) else end_time_val
        if not start_time or not end_time:
            return Response({'time': ['Invalid start_time or end_time format.']}, status=status.HTTP_400_BAD_REQUEST)
        if end_time <= start_time:
            return Response({'end_time': ['end_time must be after start_time (overnight shifts are not supported).']}, status=status.HTTP_400_BAD_REQUEST)

        headcount = task.required_people if task else int(data.get('headcount') or 1)
        employees = data.get('employees', [])
        if len(employees) > headcount:
            return Response(
                {'employees': [f'Cannot add more than {headcount} employees to this schedule (headcount required by task).']},
                status=status.HTTP_400_BAD_REQUEST
            )

        emp_profiles = []
        for emp_id in employees:
            profile = EmployeeProfile.objects.filter(pk=emp_id).first()
            if not profile:
                return Response({'employees': [f'Employee #{emp_id} does not exist.']}, status=status.HTTP_400_BAD_REQUEST)
            clash = Schedule.objects.filter(
                employee__user=profile.user, shift_date=shift_date, start_time__lt=end_time, end_time__gt=start_time
            ).exclude(status=Schedule.Status.CANCELLED).first()
            if clash:
                return Response(
                    {'non_field_errors': [
                        f'Overlaps existing schedule #{clash.pk} for this employee '
                        f'({clash.start_time:%H:%M}-{clash.end_time:%H:%M} on {clash.shift_date}).'
                    ]},
                    status=status.HTTP_400_BAD_REQUEST
                )
            emp_profiles.append(profile)

        notes = data.get('notes', '')
        sched_status = data.get('status', Schedule.Status.SCHEDULED)
        dept_val = data.get('department')
        sched_dept = Department.objects.filter(pk=dept_val).first() if dept_val else None
        comp_val = data.get('company')
        sched_comp = Company.objects.filter(pk=comp_val).first() if comp_val else None

        created_schedules = []
        with transaction.atomic():
            for profile in emp_profiles:
                s = Schedule.objects.create(
                    company=sched_comp,
                    department=sched_dept,
                    task=task,
                    task_name=task_name,
                    employee=profile,
                    shift_date=shift_date,
                    start_time=start_time,
                    end_time=end_time,
                    status=sched_status,
                    notes=notes,
                )
                created_schedules.append(s)

            rem_slots = headcount - len(emp_profiles)
            for _ in range(rem_slots):
                s = Schedule.objects.create(
                    company=sched_comp,
                    department=sched_dept,
                    task=task,
                    task_name=task_name,
                    employee=None,
                    shift_date=shift_date,
                    start_time=start_time,
                    end_time=end_time,
                    status=sched_status,
                    notes=notes,
                )
                created_schedules.append(s)

        serializer = ScheduleSerializer(created_schedules, many=True)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['post'], url_path='create-entry')
    def create_entry(self, request):
        return self._create_entry_with_employees(request.data)

    @action(detail=False, methods=['post'], url_path='assign-employees')
    def assign_employees(self, request):
        schedule_id = request.data.get('schedule_id')
        task_id = request.data.get('task')
        task = Task.objects.filter(pk=task_id).first() if task_id else None
        shift_date = parse_date(str(request.data.get('shift_date', '')))
        start_time = parse_time(str(request.data.get('start_time', '')))
        end_time = parse_time(str(request.data.get('end_time', '')))
        employees = request.data.get('employees', [])
        if not employees and 'employee' in request.data:
            employees = [request.data['employee']]
        notes = request.data.get('notes', '')

        if schedule_id and not (shift_date and start_time and end_time):
            target = Schedule.objects.filter(pk=schedule_id).first()
            if not target:
                return Response({'schedule_id': 'Schedule does not exist.'}, status=status.HTTP_404_NOT_FOUND)
            task = target.task
            shift_date = target.shift_date
            start_time = target.start_time
            end_time = target.end_time
            task_name = target.task_name
        else:
            task_name = (request.data.get('task_name') or (task.name if task else '')).strip()

        existing_qs = Schedule.objects.filter(
            shift_date=shift_date, start_time=start_time, end_time=end_time
        ).exclude(status=Schedule.Status.CANCELLED)
        if task:
            existing_qs = existing_qs.filter(task=task)
        else:
            existing_qs = existing_qs.filter(task_name=task_name)

        req_headcount = int(request.data.get('headcount') or 0)
        if existing_qs.exists():
            # Existing slots define the shift's current headcount (including manual edits).
            if task and not req_headcount:
                headcount = max(task.required_people, existing_qs.count())
            elif not task:
                headcount = max(existing_qs.count(), req_headcount, 1)
            else:
                headcount = existing_qs.count()
        elif task:
            headcount = task.required_people
        else:
            headcount = max(req_headcount, 1)

        already_assigned = existing_qs.filter(employee__isnull=False).count()
        if already_assigned + len(employees) > headcount:
            return Response(
                {'employees': [f'Cannot add {len(employees)} employee(s): would exceed headcount limit of {headcount} (currently {already_assigned} assigned).']},
                status=status.HTTP_400_BAD_REQUEST
            )

        emp_profiles = []
        for emp_id in employees:
            profile = EmployeeProfile.objects.filter(pk=emp_id).first()
            if not profile:
                return Response({'employees': [f'Employee #{emp_id} does not exist.']}, status=status.HTTP_400_BAD_REQUEST)
            clash = Schedule.objects.filter(
                employee__user=profile.user, shift_date=shift_date, start_time__lt=end_time, end_time__gt=start_time
            ).exclude(status=Schedule.Status.CANCELLED).first()
            if clash:
                return Response(
                    {'non_field_errors': [
                        f'Overlaps existing schedule #{clash.pk} for this employee '
                        f'({clash.start_time:%H:%M}-{clash.end_time:%H:%M} on {clash.shift_date}).'
                    ]},
                    status=status.HTTP_400_BAD_REQUEST
                )
            emp_profiles.append(profile)

        updated_schedules = []
        template_slot = existing_qs.first()
        with transaction.atomic():
            unassigned_slots = list(existing_qs.filter(employee__isnull=True))
            for profile in emp_profiles:
                if unassigned_slots:
                    slot = unassigned_slots.pop(0)
                    slot.employee = profile
                    if notes:
                        slot.notes = notes
                    slot.save()
                    updated_schedules.append(slot)
                else:
                    s = Schedule.objects.create(
                        company=template_slot.company if template_slot else profile.company,
                        department=template_slot.department if template_slot else profile.department,
                        task=task,
                        task_name=task_name,
                        employee=profile,
                        shift_date=shift_date,
                        start_time=start_time,
                        end_time=end_time,
                        status=Schedule.Status.SCHEDULED,
                        notes=notes,
                    )
                    updated_schedules.append(s)

        return Response(ScheduleSerializer(updated_schedules, many=True).data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='update-entry')
    def update_entry(self, request):
        raw_ids = request.data.get('schedule_ids')
        if isinstance(raw_ids, list) and raw_ids:
            schedule_ids = raw_ids
        elif request.data.get('schedule_id') is not None:
            schedule_ids = [request.data.get('schedule_id')]
        else:
            return Response(
                {'detail': 'schedule_ids or schedule_id is required.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        rows = list(
            Schedule.objects.filter(pk__in=schedule_ids)
            .exclude(status=Schedule.Status.CANCELLED)
            .select_related('employee__user', 'employee__department', 'company', 'department', 'task')
            .order_by('id')
        )
        if not rows:
            return Response({'detail': 'Schedule does not exist.'}, status=status.HTTP_404_NOT_FOUND)

        template = rows[0]

        if 'task_name' in request.data or 'name' in request.data:
            raw_name = request.data.get('task_name') if 'task_name' in request.data else request.data.get('name')
            task_name = str(raw_name or '').strip()
            if not task_name:
                return Response({'task_name': ['task_name cannot be blank.']}, status=status.HTTP_400_BAD_REQUEST)
        else:
            task_name = template.task_name

        start_val = request.data.get('start_time')
        if start_val is not None:
            start_time = parse_time(str(start_val)) if isinstance(start_val, str) else start_val
            if not start_time:
                return Response({'start_time': ['Invalid start_time format.']}, status=status.HTTP_400_BAD_REQUEST)
        else:
            start_time = template.start_time

        end_val = request.data.get('end_time')
        if end_val is not None:
            end_time = parse_time(str(end_val)) if isinstance(end_val, str) else end_val
            if not end_time:
                return Response({'end_time': ['Invalid end_time format.']}, status=status.HTTP_400_BAD_REQUEST)
        else:
            end_time = template.end_time

        if end_time <= start_time:
            return Response(
                {'end_time': ['end_time must be after start_time (overnight shifts are not supported).']},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if 'headcount' in request.data and request.data.get('headcount') is not None:
            try:
                headcount = int(request.data.get('headcount'))
            except (TypeError, ValueError):
                return Response({'headcount': ['headcount must be a whole number.']}, status=status.HTTP_400_BAD_REQUEST)
            if headcount < 1:
                return Response({'headcount': ['headcount must be at least 1.']}, status=status.HTTP_400_BAD_REQUEST)
        else:
            headcount = len(rows)

        assigned_rows = [r for r in rows if r.employee_id is not None]
        unassigned_rows = [r for r in rows if r.employee_id is None]

        if headcount < len(assigned_rows):
            return Response(
                {'headcount': [f'Cannot reduce headcount to {headcount}: {len(assigned_rows)} employee(s) are already assigned.']},
                status=status.HTTP_400_BAD_REQUEST,
            )

        for r in assigned_rows:
            clash = (
                Schedule.objects.filter(
                    employee__user=r.employee.user,
                    shift_date=r.shift_date,
                    start_time__lt=end_time,
                    end_time__gt=start_time,
                )
                .exclude(status=Schedule.Status.CANCELLED)
                .exclude(pk=r.pk)
                .first()
            )
            if clash:
                return Response(
                    {'non_field_errors': [
                        f'Overlaps existing schedule #{clash.pk} for this employee '
                        f'({clash.start_time:%H:%M}-{clash.end_time:%H:%M} on {clash.shift_date}).'
                    ]},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        fallback_company = template.company or next((r.employee.company for r in assigned_rows if r.employee and r.employee.company_id), None)
        fallback_dept = template.department or next((r.employee.department for r in assigned_rows if r.employee and r.employee.department_id), None)

        with transaction.atomic():
            kept_rows = list(rows)
            if headcount < len(rows):
                to_remove_count = len(rows) - headcount
                remove_rows = unassigned_rows[-to_remove_count:]
                remove_ids = {r.pk for r in remove_rows}
                Schedule.objects.filter(pk__in=remove_ids).delete()
                kept_rows = [r for r in rows if r.pk not in remove_ids]

            for r in kept_rows:
                r.task_name = task_name
                r.start_time = start_time
                r.end_time = end_time
                if not r.company_id and fallback_company:
                    r.company = fallback_company
                if not r.department_id and fallback_dept:
                    r.department = fallback_dept
                r.save(update_fields=['company', 'department', 'task_name', 'start_time', 'end_time', 'modified_at'])

            extra_slots = headcount - len(kept_rows)
            for _ in range(extra_slots):
                new_slot = Schedule.objects.create(
                    company=fallback_company,
                    department=fallback_dept,
                    task=template.task,
                    task_name=task_name,
                    employee=None,
                    shift_date=template.shift_date,
                    start_time=start_time,
                    end_time=end_time,
                    status=template.status,
                    notes='',
                )
                kept_rows.append(new_slot)

        return Response(ScheduleSerializer(kept_rows, many=True).data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='delete-entry')
    def delete_entry(self, request):
        schedule_ids = request.data.get('schedule_ids', [])
        if schedule_ids:
            Schedule.objects.filter(pk__in=schedule_ids).delete()
            return Response(status=status.HTTP_204_NO_CONTENT)
        task_id = request.data.get('task')
        shift_date = parse_date(str(request.data.get('shift_date', '')))
        start_time = parse_time(str(request.data.get('start_time', '')))
        end_time = parse_time(str(request.data.get('end_time', '')))
        if shift_date and start_time and end_time:
            qs = Schedule.objects.filter(shift_date=shift_date, start_time=start_time, end_time=end_time)
            if task_id:
                qs = qs.filter(task_id=task_id)
            else:
                qs = qs.filter(task_name=request.data.get('task_name', ''))
            qs.delete()
            return Response(status=status.HTTP_204_NO_CONTENT)
        return Response({'detail': 'schedule_ids or (task, shift_date, start_time, end_time) required.'}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=False, methods=['post'], url_path='unassign')
    def unassign(self, request):
        schedule_id = request.data.get('schedule_id') or request.data.get('assignment')
        if not schedule_id:
            return Response({'detail': 'schedule_id is required.'}, status=status.HTTP_400_BAD_REQUEST)
        schedule = get_object_or_404(Schedule, pk=schedule_id)
        if not schedule.department_id and schedule.employee and schedule.employee.department_id:
            schedule.department = schedule.employee.department
        if not schedule.company_id and schedule.employee and schedule.employee.company_id:
            schedule.company = schedule.employee.company
        schedule.employee = None
        schedule.save()
        return Response(ScheduleSerializer(schedule).data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='set-note')
    def set_note(self, request):
        schedule_id = request.data.get('schedule_id') or request.data.get('assignment')
        note = request.data.get('note', '')
        if not schedule_id:
            return Response({'detail': 'schedule_id is required.'}, status=status.HTTP_400_BAD_REQUEST)
        schedule = get_object_or_404(Schedule, pk=schedule_id)
        schedule.notes = note
        schedule.save()
        return Response(ScheduleSerializer(schedule).data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='generate')
    def generate(self, request):
        """
        POST /api/schedules/generate/
        Body: { "company_id": 1, "week_start": "YYYY-MM-DD", "department_id": null, "clear_existing": false }
        Generates weekly shift slots based on company open hours, projects, and task configurations.
        """
        serializer = GenerateShiftsSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        company = Company.objects.get(pk=data['company_id'])
        department = None
        if data.get('department_id'):
            department = Department.objects.get(pk=data['department_id'])
        _require_schedule_staff(request.user, company_id=company.id, department_id=department.id if department else None)

        service = ShiftGeneratorService(
            company=company,
            week_start=data['week_start'],
            department=department,
            clear_existing=data.get('clear_existing', False),
        )
        try:
            result = service.generate()
            return Response(result, status=status.HTTP_201_CREATED)
        except DjangoValidationError as exc:
            msg = exc.message if hasattr(exc, 'message') else str(exc)
            return Response({'error': msg}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=False, methods=['post'], url_path='assign')
    def assign(self, request):
        """
        POST /api/schedules/assign/
        Body: { "company_id": 1, "week_start": "YYYY-MM-DD", "department_id": null, "forced_groups": [[1, 2]] }
        Assigns employees to unassigned schedule slots using OR-Tools CP-SAT.
        """
        serializer = AssignShiftsSerializer(data=request.data, context={'request': request})
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        company = Company.objects.get(pk=data['company_id'])
        department = None
        if data.get('department_id'):
            department = Department.objects.get(pk=data['department_id'])
        _require_schedule_staff(request.user, company_id=company.id, department_id=department.id if department else None)

        service = SmartShiftAssignerService(
            company=company,
            week_start=data['week_start'],
            department=department,
            forced_groups=data.get('forced_groups', []),
        )
        try:
            result = service.assign()
            return Response(result, status=status.HTTP_200_OK)
        except DjangoValidationError as exc:
            msg = exc.message if hasattr(exc, 'message') else str(exc)
            return Response({'error': msg}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=False, methods=['post'], url_path='clear-assignments')
    def clear_assignments(self, request):
        """
        POST /api/schedules/clear-assignments/
        Body: { "company_id": 1, "week_start": "YYYY-MM-DD", "department_id": null }
        Unassigns all employees from scheduled shifts in the specified week (leaving shifts as empty slots).
        """
        company_id = request.data.get('company_id')
        dept_id = request.data.get('department_id') or request.data.get('department')
        dept_ids = request.data.get('department_ids')
        week_start_str = request.data.get('week_start') or request.data.get('date_from')

        if not company_id and dept_id:
            dept = Department.objects.filter(pk=dept_id).first()
            if dept:
                company_id = dept.company_id
        if not company_id and request.user.is_authenticated:
            prof = getattr(request.user, 'employee_profiles', None)
            if prof and prof.exists():
                company_id = prof.first().company_id
        _require_schedule_staff(request.user, company_id=company_id, department_id=dept_id)

        if not week_start_str:
            return Response({'error': 'week_start is required.'}, status=status.HTTP_400_BAD_REQUEST)

        week_start = parse_date(str(week_start_str))
        if not week_start:
            return Response({'error': 'Invalid week_start format.'}, status=status.HTTP_400_BAD_REQUEST)

        monday = week_start - timedelta(days=week_start.weekday())
        sunday = monday + timedelta(days=6)

        qs = Schedule.objects.filter(
            shift_date__gte=monday,
            shift_date__lte=sunday,
            status=Schedule.Status.SCHEDULED,
        )
        if dept_ids and isinstance(dept_ids, list):
            qs = qs.filter(Q(task__department_id__in=dept_ids) | Q(department_id__in=dept_ids) | Q(employee__department_id__in=dept_ids))
        elif dept_id:
            qs = qs.filter(Q(task__department_id=dept_id) | Q(department_id=dept_id) | Q(employee__department_id=dept_id))
        elif company_id:
            qs = qs.filter(Q(task__company_id=company_id) | Q(company_id=company_id) | Q(department__company_id=company_id) | Q(employee__company_id=company_id))

        count_updated = qs.filter(employee__isnull=False).update(employee=None)

        return Response({
            'company_id': company_id,
            'week_start': monday.isoformat(),
            'week_end': sunday.isoformat(),
            'department_id': dept_id,
            'cleared_count': count_updated,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='clear-shifts')
    def clear_shifts(self, request):
        """
        POST /api/schedules/clear-shifts/
        Body: { "company_id": 1, "week_start": "YYYY-MM-DD", "department_id": null }
        Deletes all scheduled shift entries for the specified week (leaving 0 shifts).
        """
        company_id = request.data.get('company_id')
        dept_id = request.data.get('department_id') or request.data.get('department')
        dept_ids = request.data.get('department_ids')
        week_start_str = request.data.get('week_start') or request.data.get('date_from')

        if not company_id and dept_id:
            dept = Department.objects.filter(pk=dept_id).first()
            if dept:
                company_id = dept.company_id
        if not company_id and request.user.is_authenticated:
            prof = getattr(request.user, 'employee_profiles', None)
            if prof and prof.exists():
                company_id = prof.first().company_id
        _require_schedule_staff(request.user, company_id=company_id, department_id=dept_id)

        if not week_start_str:
            return Response({'error': 'week_start is required.'}, status=status.HTTP_400_BAD_REQUEST)

        week_start = parse_date(str(week_start_str))
        if not week_start:
            return Response({'error': 'Invalid week_start format.'}, status=status.HTTP_400_BAD_REQUEST)

        monday = week_start - timedelta(days=week_start.weekday())
        sunday = monday + timedelta(days=6)

        qs = Schedule.objects.filter(
            shift_date__gte=monday,
            shift_date__lte=sunday,
        )
        if dept_ids and isinstance(dept_ids, list):
            qs = qs.filter(Q(task__department_id__in=dept_ids) | Q(department_id__in=dept_ids) | Q(employee__department_id__in=dept_ids))
        elif dept_id:
            qs = qs.filter(Q(task__department_id=dept_id) | Q(department_id=dept_id) | Q(employee__department_id=dept_id))
        elif company_id:
            qs = qs.filter(Q(task__company_id=company_id) | Q(company_id=company_id) | Q(department__company_id=company_id) | Q(employee__company_id=company_id))

        count_deleted, _ = qs.delete()

        return Response({
            'company_id': company_id,
            'week_start': monday.isoformat(),
            'week_end': sunday.isoformat(),
            'department_id': dept_id,
            'deleted_count': count_deleted,
        }, status=status.HTTP_200_OK)


class CompatibilityScoreViewSet(viewsets.ModelViewSet):
    """
    CRUD for pairwise compatibility ratings.
    Optional list filters: ?company=<id> ?employee=<id> (returns every rating that involves that employee on either side).
    """
    serializer_class = CompatibilityScoreSerializer

    def get_queryset(self):
        qs = CompatibilityScore.objects.select_related('employee_a__user', 'employee_b__user')
        if 'company' in self.request.query_params:
            qs = qs.filter(employee_a__company_id=int_param(self.request.query_params, 'company'))
        if 'employee' in self.request.query_params:
            try:
                employee_id = int(self.request.query_params['employee'])
            except ValueError:
                raise serializers.ValidationError({'employee': 'Must be a whole number.'})
            qs = qs.filter(Q(employee_a_id=employee_id) | Q(employee_b_id=employee_id))
        return qs

    def perform_create(self, serializer):
        serializer.save(rated_by=self.request.user)

    def perform_update(self, serializer):
        serializer.save(rated_by=self.request.user)


# --- query-string helpers shared by the viewsets below -------------------------------------------

def int_param(params, name):
    try:
        return int(params[name])
    except ValueError:
        raise serializers.ValidationError({name: 'Must be a whole number.'})


def date_param(params, name):
    try:
        value = parse_date(params[name])
    except ValueError:  # well-formed but impossible, e.g. 2026-13-45
        value = None
    if value is None:
        raise serializers.ValidationError({name: 'Enter a valid date in YYYY-MM-DD format.'})
    return value


def choice_param(params, name, choices):
    if params[name] not in choices:
        raise serializers.ValidationError({name: f'Must be one of: {", ".join(map(str, choices))}.'})
    return params[name]


def bool_param(params, name):
    value = params[name].lower()
    if value in ('true', '1'):
        return True
    if value in ('false', '0'):
        return False
    raise serializers.ValidationError({name: 'Must be true or false.'})


class AvailabilitySlotViewSet(viewsets.ModelViewSet):
    """
    CRUD for recurring weekly availability slots.
    Optional list filters: ?employee=<id> ?department=<id> ?day_of_week=0-6 (0 = Monday)
    """
    serializer_class = AvailabilitySlotSerializer

    def get_queryset(self):
        qs = AvailabilitySlot.objects.select_related('employee__user')
        params = self.request.query_params
        if 'employee' in params:
            qs = qs.filter(employee_id=int_param(params, 'employee'))
        if 'department' in params:
            qs = qs.filter(employee__department_id=int_param(params, 'department'))
        if 'day_of_week' in params:
            day = int_param(params, 'day_of_week')
            if day not in AvailabilitySlot.Day.values:
                raise serializers.ValidationError({'day_of_week': 'Must be 0 (Monday) to 6 (Sunday).'})
            qs = qs.filter(day_of_week=day)
        return qs

    @action(detail=False, methods=['get', 'put'], url_path='days')
    def days(self, request):
        emp_id = request.query_params.get('employee')
        prof = None
        if emp_id and str(emp_id).isdigit():
            prof = request.user.employee_profiles.filter(pk=int(emp_id)).first()
            if not prof:
                staff_prof = _staff_profile_for_company(request.user)
                if staff_prof:
                    prof = EmployeeProfile.objects.filter(pk=int(emp_id), company_id=staff_prof.company_id).first()
        if not prof:
            prof = request.user.employee_profiles.first()
        if not prof:
            raise serializers.ValidationError({'detail': 'No active employee profile found.'})

        if request.method == 'GET':
            return Response({
                'employee': prof.id,
                'unavailable_days': sorted({int(d) for d in (prof.unavailable_days or []) if 0 <= int(d) <= 6}),
            })

        raw_days = request.data.get('unavailable_days', [])
        if not isinstance(raw_days, list):
            raise serializers.ValidationError({'unavailable_days': 'Must be a list of weekday indices (0-6).'})
        cleaned = []
        for item in raw_days:
            if isinstance(item, bool) or not isinstance(item, int) or item not in AvailabilitySlot.Day.values:
                raise serializers.ValidationError({'unavailable_days': 'Each entry must be an integer from 0 (Monday) to 6 (Sunday).'})
            if item not in cleaned:
                cleaned.append(item)
        cleaned.sort()
        prof.unavailable_days = cleaned
        prof.save(update_fields=['unavailable_days', 'modified_at'])
        return Response({'employee': prof.id, 'unavailable_days': cleaned})


class TimeOffRequestViewSet(viewsets.ModelViewSet):
    """
    CRUD for time-off requests. New requests are always "pending"; approve or deny with a PATCH on status.
    Optional list filters: ?company=<id> ?employee=<id> ?department=<id> ?status=pending|approved|denied
                           ?date_from=YYYY-MM-DD ?date_to=YYYY-MM-DD  (requests that overlap that window)
    """
    serializer_class = TimeOffRequestSerializer

    def get_queryset(self):
        qs = TimeOffRequest.objects.select_related('employee__user')
        params = self.request.query_params
        if 'company' in params:
            qs = qs.filter(employee__company_id=int_param(params, 'company'))
        if 'employee' in params:
            qs = qs.filter(employee_id=int_param(params, 'employee'))
        if 'department' in params:
            qs = qs.filter(employee__department_id=int_param(params, 'department'))
        if 'status' in params:
            qs = qs.filter(status=choice_param(params, 'status', TimeOffRequest.Status.values))
        if 'date_from' in params:
            qs = qs.filter(end_date__gte=date_param(params, 'date_from'))
        if 'date_to' in params:
            qs = qs.filter(start_date__lte=date_param(params, 'date_to'))
        return qs


class ProjectViewSet(viewsets.ModelViewSet):
    """
    CRUD for projects.
    Optional list filters: ?company=<id> ?department=<id> ?priority=low|medium|high ?is_active=true|false
    """
    serializer_class = ProjectSerializer

    def get_queryset(self):
        qs = Project.objects.select_related('company', 'department').prefetch_related('tasks__employee__user', 'tasks__skills')
        params = self.request.query_params
        if 'company' in params:
            qs = qs.filter(company_id=int_param(params, 'company'))
        if 'department' in params:
            qs = qs.filter(department_id=int_param(params, 'department'))
        if 'priority' in params:
            qs = qs.filter(priority=choice_param(params, 'priority', Project.Priority.values))
        if 'is_active' in params:
            qs = qs.filter(is_active=bool_param(params, 'is_active'))
        return qs

    @action(detail=False, methods=['get'], url_path='people')
    def people(self, request):
        qs = EmployeeProfile.objects.select_related('user').order_by('user__first_name', 'user__last_name', 'id')
        params = request.query_params
        if 'company' in params:
            qs = qs.filter(company_id=int_param(params, 'company'))
        elif request.user and request.user.is_authenticated:
            prof = request.user.employee_profiles.first()
            if prof:
                qs = qs.filter(company_id=prof.company_id)
        if 'department' in params and params['department']:
            qs = qs.filter(department_id=int_param(params, 'department'))
        return Response([
            {'id': e.id, 'name': e.user.get_full_name() or e.user.email}
            for e in qs
        ])


class TaskViewSet(viewsets.ModelViewSet):
    """
    CRUD for tasks.
    Optional list filters: ?company=<id> ?department=<id> ?project=<id>
    """
    serializer_class = TaskSerializer

    def get_queryset(self):
        qs = Task.objects.select_related('company', 'department', 'project', 'employee__user').prefetch_related('skills')
        params = self.request.query_params
        if 'company' in params:
            qs = qs.filter(company_id=int_param(params, 'company'))
        if 'department' in params:
            qs = qs.filter(department_id=int_param(params, 'department'))
        if 'project' in params:
            qs = qs.filter(project_id=int_param(params, 'project'))
        return qs


class SkillViewSet(viewsets.ModelViewSet):
    """
    CRUD for company skills.
    Optional list filter: ?company=<id>
    """
    serializer_class = SkillSerializer

    def get_queryset(self):
        qs = Skill.objects.select_related('company').annotate(
            employees_count_val=Count('employees', distinct=True),
            tasks_count_val=Count('tasks', distinct=True),
        ).order_by('name', 'id')
        if 'company' in self.request.query_params:
            qs = qs.filter(company_id=int_param(self.request.query_params, 'company'))
        elif self.request.user.is_authenticated:
            prof = getattr(self.request.user, 'employee_profiles', None)
            if prof and prof.exists():
                qs = qs.filter(company_id=prof.first().company_id)
        return qs

    def perform_create(self, serializer):
        if 'company' not in serializer.validated_data and self.request.user.is_authenticated:
            prof = getattr(self.request.user, 'employee_profiles', None)
            if prof and prof.exists():
                serializer.save(company=prof.first().company)
                return
        serializer.save()


class DepartmentViewSet(viewsets.ModelViewSet):
    """
    CRUD for departments.
    Optional list filter: ?company=<id>
    """
    serializer_class = DepartmentSerializer

    def get_queryset(self):
        qs = Department.objects.prefetch_related('employees__user')
        if 'company' in self.request.query_params:
            qs = qs.filter(company_id=int_param(self.request.query_params, 'company'))
        return qs


class EmployeeProfileViewSet(viewsets.ModelViewSet):
    """
    CRUD for employee profiles.
    Optional list filters: ?company=<id> ?department=<id>
    """
    serializer_class = EmployeeProfileSerializer

    def get_queryset(self):
        qs = EmployeeProfile.objects.select_related('user', 'company', 'department').prefetch_related('skills')
        params = self.request.query_params
        if 'company' in params:
            qs = qs.filter(company_id=int_param(params, 'company'))
        if 'department' in params:
            qs = qs.filter(department_id=int_param(params, 'department'))
        return qs


_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'


def _generate_unique_join_code():
    for _ in range(20):
        part1 = ''.join(secrets.choice(_CODE_ALPHABET) for _ in range(4))
        part2 = ''.join(secrets.choice(_CODE_ALPHABET) for _ in range(4))
        candidate = f'{part1}-{part2}'
        if not JoinCode.objects.filter(code=candidate).exists():
            return candidate
    raise RuntimeError('Unable to generate unique join code.')


def _staff_profile_for_company(user, company_id=None):
    if not user or not user.is_authenticated:
        return None
    qs = user.employee_profiles.select_related('company', 'department').filter(
        role__in=[EmployeeProfile.Role.CEO, EmployeeProfile.Role.MANAGER]
    )
    if company_id is not None:
        qs = qs.filter(company_id=company_id)
    return qs.first()


def _require_schedule_staff(user, company_id=None, department_id=None):
    """Ensure the authenticated user is a CEO or manager for the target company."""
    resolved_company_id = company_id
    if resolved_company_id is None and department_id is not None:
        dept = Department.objects.filter(pk=department_id).only('company_id').first()
        if dept:
            resolved_company_id = dept.company_id
    prof = _staff_profile_for_company(user, company_id=resolved_company_id)
    if not prof:
        raise PermissionDenied('Only managers or the General Manager can manage schedules.')
    return prof


def _resolve_shift_scope(request, raw_data, require_staff=False):
    """Resolve department, company, and normalized week_start for shift publication/review endpoints."""
    week_start_raw = raw_data.get('week_start', '')
    dept_id = raw_data.get('department') or raw_data.get('department_id')
    company_id = raw_data.get('company_id')

    dept = Department.objects.filter(pk=dept_id).first() if (dept_id and str(dept_id) != '0') else None
    company = None
    if dept:
        company = dept.company
    elif company_id:
        company = Company.objects.filter(pk=company_id).first()
    elif request.user and request.user.is_authenticated:
        prof = getattr(request.user, 'employee_profiles', None)
        if prof and prof.exists():
            company = prof.first().company

    if require_staff:
        _require_schedule_staff(request.user, company_id=company.id if company else None)
    elif company and not request.user.employee_profiles.filter(company=company).exists():
        raise PermissionDenied('You do not belong to this company.')

    parsed_date = parse_date(str(week_start_raw)) if week_start_raw else None
    if not parsed_date:
        today = timezone.localdate() if hasattr(timezone, 'localdate') else date.today()
        parsed_date = today - timedelta(days=today.weekday())
    else:
        parsed_date = parsed_date - timedelta(days=parsed_date.weekday())

    return dept, company, parsed_date


def _build_me_payload(user):
    profile = user.employee_profiles.select_related('company', 'department').first()

    company_data = None
    if profile and profile.company:
        hours_payload = CompanyHours.serialize_company_hours(profile.company)
        is_owner = (
            profile.role == EmployeeProfile.Role.CEO
            and not EmployeeProfile.objects.filter(
                company=profile.company, role=EmployeeProfile.Role.CEO
            ).exclude(pk=profile.pk).exists()
        )
        company_data = {
            'id': profile.company.id,
            'name': profile.company.name,
            'is_owner': is_owner,
            **hours_payload,
        }

    department_data = None
    managed_departments = []
    if profile and profile.department:
        department_data = {'id': profile.department.id, 'name': profile.department.name}

    if profile and profile.company:
        all_depts = Department.objects.filter(company=profile.company)
        if profile.role in [EmployeeProfile.Role.CEO, EmployeeProfile.Role.MANAGER]:
            managed_departments = [{'id': d.id, 'name': d.name} for d in all_depts]

    can_edit = False
    if profile:
        can_edit = profile.role in [EmployeeProfile.Role.CEO, EmployeeProfile.Role.MANAGER]

    profile_data = {
        'id': profile.id,
        'role': profile.role,
        'company': company_data,
        'department': department_data,
        'extra_departments': [],
        'managed_departments': managed_departments,
        'can_edit_schedule': can_edit,
    } if profile else None

    pending_req = JoinRequest.objects.filter(
        user=user, status=JoinRequest.Status.PENDING
    ).select_related('company', 'join_code').first()
    pending_data = {
        'id': pending_req.id,
        'company': pending_req.company_id,
        'company_name': pending_req.company.name,
        'code_value': pending_req.join_code.code if pending_req.join_code else None,
        'requested_role': pending_req.join_code.role if pending_req.join_code else EmployeeProfile.Role.EMPLOYEE,
        'status': pending_req.status,
        'created_at': pending_req.created_at.isoformat(),
    } if pending_req else None

    return {
        'id': user.id,
        'email': user.email,
        'username': user.username,
        'first_name': user.first_name,
        'last_name': user.last_name,
        'profile': profile_data,
        'pending_join_request': pending_data,
        'unread_notifications': 0
    }


class JoinCodeViewSet(viewsets.ModelViewSet):
    """
    Reusable company invite codes for CEOs and managers.
    GET /api/join-codes/ -> active/historical codes for the company (with uses_count).
    POST /api/join-codes/ or POST /api/join-codes/ensure/ -> returns active code or creates one.
    POST /api/join-codes/{id}/regenerate/ -> deactivates old code and mints a fresh one.
    DELETE /api/join-codes/{id}/ -> deactivates the code (keeps historical usage count).
    """
    serializer_class = JoinCodeSerializer
    http_method_names = ['get', 'post', 'delete', 'head', 'options']

    def _resolve_staff(self):
        company_param = self.request.query_params.get('company') or self.request.data.get('company')
        company_id = int(company_param) if company_param is not None and str(company_param).isdigit() else None
        prof = _staff_profile_for_company(self.request.user, company_id=company_id)
        if not prof:
            raise PermissionDenied('Only managers or the General Manager can manage invite codes.')
        return prof

    def get_queryset(self):
        prof = self._resolve_staff()
        qs = JoinCode.objects.filter(company_id=prof.company_id).select_related('created_by').annotate(
            uses_count_val=Count('requests__user', distinct=True)
        )
        if 'is_active' in self.request.query_params:
            qs = qs.filter(is_active=bool_param(self.request.query_params, 'is_active'))
        return qs

    def _validate_role(self, prof, role):
        if role not in (EmployeeProfile.Role.EMPLOYEE, EmployeeProfile.Role.MANAGER):
            raise serializers.ValidationError({'role': 'Role must be employee or manager.'})
        if role == EmployeeProfile.Role.MANAGER and prof.role != EmployeeProfile.Role.CEO:
            raise PermissionDenied('Only the General Manager can manage manager invite codes.')

    def _get_or_create_code(self, prof, role, regenerate=False):
        with transaction.atomic():
            if not regenerate:
                existing = JoinCode.objects.filter(
                    company=prof.company, role=role, is_active=True
                ).annotate(uses_count_val=Count('requests__user', distinct=True)).first()
                if existing:
                    return existing, False
            JoinCode.objects.filter(company=prof.company, role=role, is_active=True).update(is_active=False)
            created = JoinCode.objects.create(
                company=prof.company,
                code=_generate_unique_join_code(),
                role=role,
                is_active=True,
                created_by=self.request.user,
            )
            created.uses_count_val = 0
            return created, True

    def create(self, request, *args, **kwargs):
        prof = self._resolve_staff()
        role = request.data.get('role') or EmployeeProfile.Role.EMPLOYEE
        self._validate_role(prof, role)
        regenerate = bool(request.data.get('regenerate', False))
        code_obj, created = self._get_or_create_code(prof, role, regenerate=regenerate)
        serializer = self.get_serializer(code_obj)
        return Response(serializer.data, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='ensure')
    def ensure(self, request):
        prof = self._resolve_staff()
        role = request.data.get('role') or EmployeeProfile.Role.EMPLOYEE
        self._validate_role(prof, role)
        code_obj, created = self._get_or_create_code(prof, role, regenerate=False)
        serializer = self.get_serializer(code_obj)
        return Response(serializer.data, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='regenerate')
    def regenerate(self, request, pk=None):
        code_obj = self.get_object()
        prof = self._resolve_staff()
        if code_obj.company_id != prof.company_id:
            raise PermissionDenied('Cannot regenerate code for another company.')
        self._validate_role(prof, code_obj.role)
        new_code, _ = self._get_or_create_code(prof, code_obj.role, regenerate=True)
        return Response(self.get_serializer(new_code).data, status=status.HTTP_201_CREATED)

    def perform_destroy(self, instance):
        prof = self._resolve_staff()
        if instance.company_id != prof.company_id:
            raise PermissionDenied('Cannot revoke code for another company.')
        self._validate_role(prof, instance.role)
        instance.is_active = False
        instance.save(update_fields=['is_active'])


class JoinRequestViewSet(viewsets.ReadOnlyModelViewSet):
    """
    Pending/historical company join requests created when users redeem a JoinCode.
    Staff can list, accept (assigning a department), or decline requests; requesters can withdraw.
    """
    serializer_class = JoinRequestSerializer

    def get_queryset(self):
        params = self.request.query_params
        company_param = params.get('company')
        company_id = int_param(params, 'company') if company_param is not None else None
        staff_prof = _staff_profile_for_company(self.request.user, company_id=company_id)

        qs = JoinRequest.objects.select_related('user', 'company', 'join_code', 'reviewed_by')
        if staff_prof:
            qs = qs.filter(company_id=staff_prof.company_id)
        else:
            qs = qs.filter(user=self.request.user)
            if company_id is not None:
                qs = qs.filter(company_id=company_id)

        if 'status' in params:
            qs = qs.filter(status=choice_param(params, 'status', JoinRequest.Status.values))
        return qs

    @action(detail=True, methods=['post'], url_path='accept')
    def accept(self, request, pk=None):
        join_req = get_object_or_404(JoinRequest.objects.select_related('user', 'company', 'join_code'), pk=pk)
        staff_prof = _staff_profile_for_company(request.user, company_id=join_req.company_id)
        if not staff_prof:
            raise PermissionDenied('Only managers or the General Manager of this company can accept requests.')
        if join_req.status != JoinRequest.Status.PENDING:
            return Response({'detail': 'This join request has already been resolved.'}, status=status.HTTP_400_BAD_REQUEST)

        dept_id = request.data.get('department')
        if not dept_id:
            return Response({'department': ['Please select a department.']}, status=status.HTTP_400_BAD_REQUEST)
        dept = Department.objects.filter(pk=dept_id, company_id=join_req.company_id).first()
        if not dept:
            return Response({'department': ['Department does not belong to this company.']}, status=status.HTTP_400_BAD_REQUEST)

        default_role = join_req.join_code.role if join_req.join_code else EmployeeProfile.Role.EMPLOYEE
        role = request.data.get('role') or default_role
        if role not in EmployeeProfile.Role.values:
            return Response({'role': ['Invalid role.']}, status=status.HTTP_400_BAD_REQUEST)
        if role != EmployeeProfile.Role.EMPLOYEE and staff_prof.role != EmployeeProfile.Role.CEO:
            raise PermissionDenied('Only the General Manager can assign manager or CEO roles.')

        position = (request.data.get('position') or '').strip()
        pay_rate = request.data.get('pay_rate', None)
        productivity_score = request.data.get('productivity_score', None)
        if pay_rate == '':
            pay_rate = None
        if productivity_score == '':
            productivity_score = None

        with transaction.atomic():
            if EmployeeProfile.objects.filter(user=join_req.user, company=join_req.company).exists():
                return Response({'detail': 'User is already an employee of this company.'}, status=status.HTTP_400_BAD_REQUEST)

            profile = EmployeeProfile(
                user=join_req.user,
                company=join_req.company,
                department=dept,
                role=role,
                position=position,
                pay_rate=pay_rate,
                productivity_score=productivity_score,
            )
            profile.save()

            join_req.status = JoinRequest.Status.ACCEPTED
            join_req.reviewed_by = request.user
            join_req.resolved_at = timezone.now()
            join_req.save(update_fields=['status', 'reviewed_by', 'resolved_at'])

        return Response(EmployeeProfileSerializer(profile, context={'request': request}).data, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'], url_path='decline')
    def decline(self, request, pk=None):
        join_req = get_object_or_404(JoinRequest.objects.select_related('user', 'company', 'join_code'), pk=pk)
        staff_prof = _staff_profile_for_company(request.user, company_id=join_req.company_id)
        if not staff_prof:
            raise PermissionDenied('Only managers or the General Manager of this company can decline requests.')
        if join_req.status != JoinRequest.Status.PENDING:
            return Response({'detail': 'This join request has already been resolved.'}, status=status.HTTP_400_BAD_REQUEST)

        join_req.status = JoinRequest.Status.DECLINED
        join_req.reviewed_by = request.user
        join_req.resolved_at = timezone.now()
        join_req.save(update_fields=['status', 'reviewed_by', 'resolved_at'])
        return Response(JoinRequestSerializer(join_req).data, status=status.HTTP_200_OK)

    def destroy(self, request, *args, **kwargs):
        join_req = get_object_or_404(JoinRequest, pk=kwargs['pk'])
        is_owner = join_req.user_id == request.user.pk and join_req.status == JoinRequest.Status.PENDING
        is_staff = _staff_profile_for_company(request.user, company_id=join_req.company_id) is not None
        if not is_owner and not is_staff:
            raise PermissionDenied('You do not have permission to remove this join request.')
        join_req.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


@api_view(['GET'])
@permission_classes([AllowAny])
def me(request):
    user = request.user
    if not user or not user.is_authenticated:
        return Response({'detail': 'Authentication credentials were not provided.'}, status=status.HTTP_401_UNAUTHORIZED)
    return Response(_build_me_payload(user))


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def join_company(request):
    raw_code = (request.data.get('join_code') or '').strip()
    if not raw_code:
        return Response({'join_code': ['Enter a join code.']}, status=status.HTTP_400_BAD_REQUEST)

    code_obj = JoinCode.objects.select_related('company').filter(code__iexact=raw_code, is_active=True).first()
    if not code_obj:
        return Response({'detail': 'Invalid or inactive join code.'}, status=status.HTTP_400_BAD_REQUEST)

    if EmployeeProfile.objects.filter(user=request.user, company=code_obj.company).exists():
        return Response({'detail': 'You already belong to this company.'}, status=status.HTTP_400_BAD_REQUEST)

    if JoinRequest.objects.filter(user=request.user, company=code_obj.company, status=JoinRequest.Status.PENDING).exists():
        return Response({'detail': 'You already have a pending request to join this company.'}, status=status.HTTP_400_BAD_REQUEST)

    JoinRequest.objects.create(
        user=request.user,
        company=code_obj.company,
        join_code=code_obj,
        status=JoinRequest.Status.PENDING,
    )
    return Response(_build_me_payload(request.user), status=status.HTTP_201_CREATED)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def leave_company(request):
    profile = request.user.employee_profiles.select_related('company').first()
    if not profile:
        return Response(_build_me_payload(request.user), status=status.HTTP_200_OK)

    company = profile.company
    data = request.data or {}
    typed_name = (data.get('company_name') or '').strip()
    if typed_name != company.name.strip():
        return Response(
            {'company_name': [f'Please type "{company.name}" to confirm.']},
            status=status.HTTP_400_BAD_REQUEST,
        )

    is_owner = (
        profile.role == EmployeeProfile.Role.CEO
        and not EmployeeProfile.objects.filter(
            company=company, role=EmployeeProfile.Role.CEO
        ).exclude(pk=profile.pk).exists()
    )

    if is_owner:
        password = data.get('password') or ''
        if not password:
            return Response(
                {'password': ['Password is required to permanently delete the company.']},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not request.user.check_password(password):
            return Response(
                {'password': ['Incorrect password. Please try again.']},
                status=status.HTTP_400_BAD_REQUEST,
            )
        with transaction.atomic():
            # EmployeeProfile.department uses PROTECT, so remove profiles before deleting company/departments.
            EmployeeProfile.objects.filter(company=company).delete()
            company.delete()
    else:
        profile.delete()

    return Response(_build_me_payload(request.user), status=status.HTTP_200_OK)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def create_company(request):
    name = (request.data.get('name') or '').strip()
    if not name:
        return Response({'name': ['Company name is required.']}, status=status.HTTP_400_BAD_REQUEST)

    with transaction.atomic():
        company = Company.objects.create(name=name)
        dept = Department.objects.create(company=company, name='Operations')
        EmployeeProfile.objects.create(
            user=request.user,
            company=company,
            department=dept,
            role=EmployeeProfile.Role.CEO,
            position='General Manager',
        )
        JoinCode.objects.create(
            company=company,
            code=_generate_unique_join_code(),
            role=EmployeeProfile.Role.EMPLOYEE,
            is_active=True,
            created_by=request.user,
        )
    return Response(_build_me_payload(request.user), status=status.HTTP_201_CREATED)


def _parse_company_day_pair(day_label, raw_open, raw_close, is_closed):
    if is_closed or (raw_open in (None, '') and raw_close in (None, '')):
        return None, None
    if raw_open in (None, '') or raw_close in (None, ''):
        raise serializers.ValidationError({
            'hours': f'{day_label}: both open_time and close_time are required when open.'
        })
    parsed_open = parse_time(str(raw_open))
    parsed_close = parse_time(str(raw_close))
    if not parsed_open or not parsed_close:
        raise serializers.ValidationError({
            'hours': f'{day_label}: invalid time format (use HH:MM or HH:MM:SS).'
        })
    if parsed_close <= parsed_open:
        raise serializers.ValidationError({
            'hours': f'{day_label}: close_time must be after open_time.'
        })
    return parsed_open, parsed_close


@api_view(['GET', 'PUT', 'PATCH'])
@permission_classes([IsAuthenticated])
def company_detail(request):
    profile = request.user.employee_profiles.select_related('company').first()
    if not profile or not profile.company:
        return Response({'detail': 'No active company found for this user.'}, status=status.HTTP_404_NOT_FOUND)

    company = profile.company
    if request.method == 'GET':
        return Response({
            'id': company.id,
            'name': company.name,
            **CompanyHours.serialize_company_hours(company),
        })

    if profile.role != EmployeeProfile.Role.CEO:
        raise PermissionDenied('Only the General Manager can update company operating hours.')

    current_map = CompanyHours.get_hours_map(company)
    ch = CompanyHours.objects.filter(company=company).first()
    if not ch:
        ch = CompanyHours(company=company)
        for idx, prefix, _label in CompanyHours.DAY_FIELDS:
            s_val, e_val = current_map[idx]
            setattr(ch, f'{prefix}_start', s_val)
            setattr(ch, f'{prefix}_end', e_val)

    data = request.data or {}
    day_lookup = {idx: (prefix, label) for idx, prefix, label in CompanyHours.DAY_FIELDS}

    if 'hours' in data:
        raw_hours = data.get('hours')
        if not isinstance(raw_hours, list):
            raise serializers.ValidationError({'hours': 'Must be a list of daily hour entries.'})
        for entry in raw_hours:
            if not isinstance(entry, dict):
                raise serializers.ValidationError({'hours': 'Each day entry must be an object.'})
            dow = entry.get('day_of_week')
            if isinstance(dow, bool) or not isinstance(dow, int) or dow not in day_lookup:
                raise serializers.ValidationError({'hours': 'day_of_week must be 0 (Monday) through 6 (Sunday).'})
            prefix, label = day_lookup[dow]
            is_closed = bool(entry.get('is_closed', False))
            s_val, e_val = _parse_company_day_pair(
                label, entry.get('open_time'), entry.get('close_time'), is_closed
            )
            setattr(ch, f'{prefix}_start', s_val)
            setattr(ch, f'{prefix}_end', e_val)
    elif 'open_time' in data or 'close_time' in data:
        s_val, e_val = _parse_company_day_pair(
            'Operating hours', data.get('open_time'), data.get('close_time'), False
        )
        for idx, prefix, _label in CompanyHours.DAY_FIELDS:
            cur_s, cur_e = getattr(ch, f'{prefix}_start'), getattr(ch, f'{prefix}_end')
            if cur_s is not None and cur_e is not None:
                setattr(ch, f'{prefix}_start', s_val)
                setattr(ch, f'{prefix}_end', e_val)
    else:
        for _idx, prefix, label in CompanyHours.DAY_FIELDS:
            sk, ek = f'{prefix}_start', f'{prefix}_end'
            if sk in data or ek in data:
                s_val, e_val = _parse_company_day_pair(label, data.get(sk), data.get(ek), False)
                setattr(ch, sk, s_val)
                setattr(ch, ek, e_val)

    ch.save()
    return Response({
        'id': company.id,
        'name': company.name,
        **CompanyHours.serialize_company_hours(company),
    })


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def shift_publication(request):
    dept, company, parsed_date = _resolve_shift_scope(request, request.query_params, require_staff=False)

    pub = None
    if company:
        if dept:
            pub = SchedulePublication.objects.filter(company=company, department=dept, week_start=parsed_date).first()
        if not pub:
            pub = SchedulePublication.objects.filter(company=company, department__isnull=True, week_start=parsed_date).first()

    is_published = pub.published if pub else False
    pub_by = None
    if pub and pub.published_by:
        pub_by = pub.published_by.get_full_name() or pub.published_by.first_name or pub.published_by.username or pub.published_by.email
    pub_at = pub.published_at.isoformat() if pub and pub.published_at else None

    dept_payload = {'id': dept.id, 'name': dept.name} if dept else {'id': 0, 'name': 'All Departments'}
    return Response({
        'department': dept_payload,
        'week_start': parsed_date.isoformat(),
        'published': is_published,
        'published_by': pub_by,
        'published_at': pub_at,
    })


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def shift_review(request):
    dept, company, parsed_date = _resolve_shift_scope(request, request.query_params, require_staff=True)
    week_end = parsed_date + timedelta(days=6)

    sched_qs = Schedule.objects.filter(shift_date__gte=parsed_date, shift_date__lte=week_end)
    if dept:
        sched_qs = sched_qs.filter(
            Q(department=dept) | Q(task__department=dept) | Q(employee__department=dept)
        )
    elif company:
        sched_qs = sched_qs.filter(
            Q(company=company) | Q(department__company=company) | Q(task__company=company) | Q(employee__company=company)
        )

    sched_list = list(sched_qs.select_related('employee__user', 'task'))
    slots = len(sched_list)
    filled_slots = [s for s in sched_list if s.employee_id is not None]
    open_slots = [s for s in sched_list if s.employee_id is None]
    filled = len(filled_slots)
    open_count = len(open_slots)

    distinct_shifts = {(s.shift_date, s.start_time, s.end_time, s.task_name or (s.task.name if s.task else '')) for s in sched_list}
    shift_count = len(distinct_shifts)

    open_shifts = []
    seen_open = set()
    for s in open_slots:
        tname = s.task_name or (s.task.name if s.task else 'Shift')
        k = (s.shift_date, s.start_time, s.end_time, tname)
        if k not in seen_open:
            seen_open.add(k)
            day_str = s.shift_date.strftime('%a %b %d')
            time_str = f"{s.start_time.strftime('%H:%M')} - {s.end_time.strftime('%H:%M')}"
            open_shifts.append(f"{tname} – {day_str} ({time_str})")

    emp_map = {}
    for s in filled_slots:
        emp = s.employee
        if not emp:
            continue
        emp_id = emp.id
        if emp_id not in emp_map:
            user = emp.user
            name = (user.get_full_name() or user.username if user else '') or f"Employee #{emp.id}"
            emp_map[emp_id] = {'name': name, 'hours': 0.0, 'shifts': 0, 'emp': emp, 'shift_dates': []}

        start_dt = datetime.combine(s.shift_date, s.start_time)
        end_dt = datetime.combine(s.shift_date, s.end_time)
        if end_dt <= start_dt:
            end_dt += timedelta(days=1)
        dur = round((end_dt - start_dt).total_seconds() / 3600.0, 1)

        emp_map[emp_id]['hours'] += dur
        emp_map[emp_id]['shifts'] += 1
        emp_map[emp_id]['shift_dates'].append(s.shift_date)

    people = [
        {'name': item['name'], 'hours': round(item['hours'], 1), 'shifts': item['shifts']}
        for item in sorted(emp_map.values(), key=lambda x: x['name'])
    ]

    warnings = []
    if open_count > 0:
        warnings.append(f"{open_count} slot{'s' if open_count != 1 else ''} still need an employee assigned.")
    for item in emp_map.values():
        if item['hours'] > 40.0:
            warnings.append(f"{item['name']} is scheduled for {item['hours']:.1f} hours (> 40h standard).")

    if emp_map:
        scheduled_emp_ids = list(emp_map.keys())
        time_offs = TimeOffRequest.objects.filter(
            employee_id__in=scheduled_emp_ids,
            status=TimeOffRequest.Status.APPROVED,
            start_date__lte=week_end,
            end_date__gte=parsed_date,
        ).select_related('employee__user')
        for to in time_offs:
            item = emp_map.get(to.employee_id)
            if item:
                conflict_dates = [d for d in item['shift_dates'] if to.start_date <= d <= to.end_date]
                if conflict_dates:
                    dates_str = ', '.join(d.strftime('%a %b %d') for d in sorted(set(conflict_dates)))
                    warnings.append(f"{item['name']} has approved time off on {dates_str}.")

    pub = None
    if company:
        if dept:
            pub = SchedulePublication.objects.filter(company=company, department=dept, week_start=parsed_date).first()
        if not pub:
            pub = SchedulePublication.objects.filter(company=company, department__isnull=True, week_start=parsed_date).first()

    pub_by = None
    if pub and pub.published_by:
        pub_by = pub.published_by.get_full_name() or pub.published_by.first_name or pub.published_by.username or pub.published_by.email
    pub_at = pub.published_at.isoformat() if pub and pub.published_at else None

    dept_payload = {'id': dept.id, 'name': dept.name} if dept else {'id': 0, 'name': 'All Departments'}
    week_label = f"Week of {parsed_date.strftime('%b %d, %Y')}"

    return Response({
        'department': dept_payload,
        'week_start': parsed_date.isoformat(),
        'week_label': week_label,
        'shift_count': shift_count,
        'slots': slots,
        'filled': filled,
        'open_slots': open_count,
        'warnings': warnings,
        'open_shifts': open_shifts,
        'people': people,
        'published': pub.published if pub else False,
        'published_by': pub_by,
        'published_at': pub_at,
    })


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def shift_publish(request):
    dept, company, parsed_date = _resolve_shift_scope(request, request.data or {}, require_staff=True)

    if not company:
        return Response({'error': 'No company found.'}, status=status.HTTP_400_BAD_REQUEST)

    pub_user = request.user if request.user and request.user.is_authenticated else None
    now = timezone.now()

    pub, _ = SchedulePublication.objects.update_or_create(
        company=company,
        department=dept,
        week_start=parsed_date,
        defaults={
            'published': True,
            'published_by': pub_user,
            'published_at': now,
        }
    )

    pub_by = None
    if pub.published_by:
        pub_by = pub.published_by.get_full_name() or pub.published_by.first_name or pub.published_by.username or pub.published_by.email
    elif pub_user:
        pub_by = pub_user.get_full_name() or pub_user.first_name or pub_user.username or pub_user.email
    else:
        pub_by = 'Manager'

    dept_payload = {'id': dept.id, 'name': dept.name} if dept else {'id': 0, 'name': 'All Departments'}
    return Response({
        'department': dept_payload,
        'week_start': parsed_date.isoformat(),
        'published': True,
        'published_by': pub_by,
        'published_at': pub.published_at.isoformat() if pub.published_at else now.isoformat(),
    })


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def shift_unpublish(request):
    dept, company, parsed_date = _resolve_shift_scope(request, request.data or {}, require_staff=True)

    if not company:
        return Response({'error': 'No company found.'}, status=status.HTTP_400_BAD_REQUEST)

    pub, _ = SchedulePublication.objects.update_or_create(
        company=company,
        department=dept,
        week_start=parsed_date,
        defaults={
            'published': False,
            'published_by': request.user if request.user and request.user.is_authenticated else None,
            'published_at': None,
        }
    )

    dept_payload = {'id': dept.id, 'name': dept.name} if dept else {'id': 0, 'name': 'All Departments'}
    return Response({
        'department': dept_payload,
        'week_start': parsed_date.isoformat(),
        'published': False,
        'published_by': None,
        'published_at': None,
    })


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def shift_auto_schedule(request):
    """
    POST /api/shifts/auto-schedule/
    Legacy or direct route: assigns employees to unassigned schedule slots using OR-Tools CP-SAT.
    Accepts { department, date_from, date_to } or { company_id, week_start, department_id }.
    """
    data = dict(request.data)
    if 'date_from' in data and 'week_start' not in data:
        data['week_start'] = data['date_from']
    if 'department' in data and 'department_id' not in data:
        data['department_id'] = data['department']

    serializer = AssignShiftsSerializer(data=data, context={'request': request})
    if serializer.is_valid():
        valid_data = serializer.validated_data
        company = Company.objects.get(pk=valid_data['company_id'])
        department = None
        if valid_data.get('department_id'):
            department = Department.objects.get(pk=valid_data['department_id'])
        _require_schedule_staff(request.user, company_id=company.id, department_id=department.id if department else None)

        service = SmartShiftAssignerService(
            company=company,
            week_start=valid_data['week_start'],
            department=department,
            forced_groups=valid_data.get('forced_groups', []),
        )
        try:
            res = service.assign()
            return Response({
                'created': res['slots_filled'],
                'open_before': res['total_unassigned_slots'],
                'open_after': res['unfillable_slots'],
                'notes': [f"Assigned {res['slots_filled']} shifts using smart scheduler (Status: {res['solver_status']})."],
                **res,
            }, status=status.HTTP_200_OK)
        except DjangoValidationError as exc:
            msg = exc.message if hasattr(exc, 'message') else str(exc)
            return Response({'error': msg}, status=status.HTTP_400_BAD_REQUEST)

    return Response({
        'created': 0,
        'open_before': 0,
        'open_after': 0,
        'notes': ['Auto-schedule completed.'],
    })


