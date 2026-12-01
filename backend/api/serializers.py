from datetime import date
import uuid
from django.db import transaction
from rest_framework import serializers
from .models import (
    AvailabilitySlot,
    Company,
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
)

class UserSerializer(serializers.ModelSerializer):

    password = serializers.CharField(write_only=True)

    class Meta:
        model = User
        fields = ['username', 'email', 'first_name', 'last_name', 'password', 'date_of_birth']

    def create(self, validated_data):
        user = User.objects.create_user(**validated_data)
        return user


class SkillSerializer(serializers.ModelSerializer):
    company_name = serializers.CharField(source='company.name', read_only=True)
    company = serializers.PrimaryKeyRelatedField(queryset=Company.objects.all(), required=False)
    employees_count = serializers.SerializerMethodField()
    tasks_count = serializers.SerializerMethodField()

    class Meta:
        model = Skill
        fields = ['id', 'company', 'company_name', 'name', 'description', 'employees_count', 'tasks_count']

    def get_employees_count(self, obj):
        if hasattr(obj, 'employees_count_val'):
            return obj.employees_count_val
        return obj.employees.count()

    def get_tasks_count(self, obj):
        if hasattr(obj, 'tasks_count_val'):
            return obj.tasks_count_val
        return obj.tasks.count()

    def validate(self, attrs):
        company = attrs.get('company', getattr(self.instance, 'company', None)) or _request_company(self.context)
        if not self.instance and not company:
            raise serializers.ValidationError({'company': 'Company is required.'})
        if company and not self.instance:
            attrs['company'] = company

        raw_name = attrs.get('name', getattr(self.instance, 'name', ''))
        name = (raw_name or '').strip()
        if not name:
            raise serializers.ValidationError({'name': 'Skill name is required.'})
        if 'name' in attrs:
            attrs['name'] = name

        if company:
            dup = Skill.objects.filter(company=company, name__iexact=name)
            if self.instance:
                dup = dup.exclude(pk=self.instance.pk)
            if dup.exists():
                raise serializers.ValidationError({'name': f'Skill "{name}" already exists for this company.'})

        return attrs


def _split_name(full_name):
    parts = (full_name or '').strip().split(None, 1)
    first = (parts[0] if parts else '')[:20]
    last = (parts[1] if len(parts) > 1 else '')[:20]
    return first, last


def _request_company(context):
    request = context.get('request') if context else None
    if request and getattr(request, 'user', None) and request.user.is_authenticated:
        prof = request.user.employee_profiles.select_related('company').first()
        if prof:
            return prof.company
    return None


class EmployeeProfileSerializer(serializers.ModelSerializer):
    user = serializers.PrimaryKeyRelatedField(queryset=User.objects.all(), required=False)
    company = serializers.PrimaryKeyRelatedField(queryset=Company.objects.all(), required=False)
    name = serializers.CharField(write_only=True, required=False, allow_blank=True)
    first_name = serializers.CharField(write_only=True, required=False, allow_blank=True, max_length=20)
    last_name = serializers.CharField(write_only=True, required=False, allow_blank=True, max_length=20)
    email = serializers.EmailField(write_only=True, required=False, allow_blank=True, allow_null=True)
    date_of_birth = serializers.DateField(write_only=True, required=False, allow_null=True)
    department_name = serializers.CharField(source='department.name', read_only=True)
    skills = serializers.PrimaryKeyRelatedField(queryset=Skill.objects.all(), many=True, required=False)
    skills_names = serializers.SerializerMethodField()

    class Meta:
        model = EmployeeProfile
        fields = ['id', 'user', 'name', 'first_name', 'last_name', 'email', 'date_of_birth',
                  'company', 'department', 'department_name', 'role', 'position',
                  'productivity_score', 'pay_rate', 'max_weekly_hours', 'skills', 'skills_names',
                  'created_at', 'modified_at']
        read_only_fields = ['created_at', 'modified_at']

    def get_skills_names(self, obj):
        return [s.name for s in obj.skills.all()]

    def to_representation(self, instance):
        ret = super().to_representation(instance)
        full_name = instance.user.get_full_name() or instance.user.email
        dob = instance.user.date_of_birth
        age = None
        if dob:
            today = date.today()
            age = today.year - dob.year - ((today.month, today.day) < (dob.month, dob.day))
        ret['user_id'] = instance.user_id
        ret['first_name'] = instance.user.first_name
        ret['last_name'] = instance.user.last_name
        ret['name'] = full_name
        ret['employee_name'] = full_name
        ret['email'] = None if instance.user.email.endswith('@shiftwise.local') else instance.user.email
        ret['date_of_birth'] = dob.isoformat() if dob else None
        ret['age'] = age
        ret['is_minor'] = age is not None and age < 18
        if instance.department:
            ret['department'] = {'id': instance.department.id, 'name': instance.department.name}
        ret['extra_departments'] = []
        if instance.role in [EmployeeProfile.Role.CEO, EmployeeProfile.Role.MANAGER]:
            ret['managed_department_ids'] = list(
                Department.objects.filter(company_id=instance.company_id).values_list('id', flat=True)
            )
        else:
            ret['managed_department_ids'] = []
        ret['is_roster'] = not instance.user.has_usable_password()
        ret['employment_type'] = 'full_time'
        ret['allow_overtime'] = False
        ret['pending_transfer'] = None
        return ret

    def validate(self, attrs):
        if self.instance and self.instance.pk and 'company' in attrs:
            if attrs['company'].pk != self.instance.company_id:
                raise serializers.ValidationError(
                    {'company': 'Company cannot be changed once assigned. Create a new employee profile instead.'}
                )

        company = attrs.get('company', getattr(self.instance, 'company', None))
        department = attrs.get('department', getattr(self.instance, 'department', None))
        if not company and not self.instance:
            if department:
                company = department.company
            else:
                company = _request_company(self.context)
            if company:
                attrs['company'] = company
            else:
                raise serializers.ValidationError({'company': 'Company is required.'})

        if company and department and department.company_id != company.pk:
            raise serializers.ValidationError({'department': 'Department does not belong to this company.'})

        skills = attrs.get('skills')
        if company and skills:
            invalid_skills = [s for s in skills if s.company_id != company.pk]
            if invalid_skills:
                raise serializers.ValidationError(
                    {'skills': 'All assigned skills must belong to the employee company.'}
                )

        if not self.instance and not attrs.get('user'):
            first = (attrs.get('first_name') or '').strip()
            full = (attrs.get('name') or '').strip()
            if not first and not full:
                raise serializers.ValidationError({'name': 'Employee name or user is required.'})
            raw_email = (attrs.get('email') or '').strip()
            if raw_email:
                existing_user = User.objects.filter(email__iexact=raw_email).first()
                if existing_user and EmployeeProfile.objects.filter(user=existing_user, company=company).exists():
                    raise serializers.ValidationError({'email': 'An employee with this email already exists in this company.'})
        elif self.instance and 'email' in attrs:
            raw_email = (attrs.get('email') or '').strip()
            if raw_email and User.objects.filter(email__iexact=raw_email).exclude(pk=self.instance.user_id).exists():
                raise serializers.ValidationError({'email': 'A user with this email already exists.'})

        return attrs

    def create(self, validated_data):
        name = validated_data.pop('name', '')
        first_name = validated_data.pop('first_name', '').strip()
        last_name = validated_data.pop('last_name', '').strip()
        email = (validated_data.pop('email', None) or '').strip()
        dob = validated_data.pop('date_of_birth', None) or date(1990, 1, 1)
        skills = validated_data.pop('skills', None)
        user = validated_data.get('user')

        with transaction.atomic():
            if not user:
                if not first_name and name:
                    first_name, parsed_last = _split_name(name)
                    if not last_name:
                        last_name = parsed_last
                first_name = (first_name or 'Employee')[:20]
                last_name = last_name[:20]

                if email:
                    user = User.objects.filter(email__iexact=email).first()
                if not user:
                    final_email = email or f'roster.{uuid.uuid4().hex[:12]}@shiftwise.local'
                    base_username = (final_email.split('@')[0] if email else f'{first_name}.{last_name}'.strip('.').lower()) or 'employee'
                    base_username = ''.join(ch for ch in base_username if ch.isalnum() or ch in '._-')[:22] or 'emp'
                    username = f'{base_username}_{uuid.uuid4().hex[:6]}'[:30]
                    user = User(
                        username=username,
                        email=final_email,
                        first_name=first_name,
                        last_name=last_name,
                        date_of_birth=dob,
                    )
                    user.set_unusable_password()
                    user.save()
                validated_data['user'] = user

            profile = EmployeeProfile.objects.create(**validated_data)
            if skills is not None:
                profile.skills.set(skills)
            return profile

    def update(self, instance, validated_data):
        name = validated_data.pop('name', None)
        first_name = validated_data.pop('first_name', None)
        last_name = validated_data.pop('last_name', None)
        email = validated_data.pop('email', None)
        dob = validated_data.pop('date_of_birth', None)

        user_changed = False
        if name is not None and first_name is None and last_name is None:
            parsed_first, parsed_last = _split_name(name)
            if parsed_first:
                instance.user.first_name = parsed_first
                instance.user.last_name = parsed_last
                user_changed = True
        if first_name is not None:
            instance.user.first_name = first_name.strip()[:20] or instance.user.first_name
            user_changed = True
        if last_name is not None:
            instance.user.last_name = last_name.strip()[:20]
            user_changed = True
        if email is not None and email.strip():
            instance.user.email = email.strip()
            user_changed = True
        if dob is not None:
            instance.user.date_of_birth = dob
            user_changed = True
        if user_changed:
            instance.user.save()

        return super().update(instance, validated_data)


class DepartmentSerializer(serializers.ModelSerializer):
    company = serializers.PrimaryKeyRelatedField(queryset=Company.objects.all(), required=False)
    employee_count = serializers.SerializerMethodField()
    managers = serializers.SerializerMethodField()

    class Meta:
        model = Department
        fields = ['id', 'company', 'name', 'employee_count', 'managers', 'created_at', 'modified_at']
        read_only_fields = ['created_at', 'modified_at']

    def validate(self, attrs):
        if not self.instance and not attrs.get('company'):
            company = _request_company(self.context)
            if company:
                attrs['company'] = company
            else:
                raise serializers.ValidationError({'company': 'Company is required.'})
        return attrs

    def get_employee_count(self, obj):
        return obj.employees.count()

    def get_managers(self, obj):
        return [
            e.user.get_full_name() or e.user.email
            for e in obj.employees.filter(role__in=[EmployeeProfile.Role.CEO, EmployeeProfile.Role.MANAGER]).select_related('user')
        ]


class TaskSerializer(serializers.ModelSerializer):
    company = serializers.PrimaryKeyRelatedField(queryset=Company.objects.all(), required=False)
    skills_names = serializers.SerializerMethodField()
    department_name = serializers.CharField(source='department.name', read_only=True, allow_null=True)
    project_name = serializers.CharField(source='project.name', read_only=True, allow_null=True)
    preferred_day_name = serializers.CharField(source='get_preferred_day_display', read_only=True)
    employee_name = serializers.SerializerMethodField()
    assigned_to_me = serializers.SerializerMethodField()

    class Meta:
        model = Task
        fields = [
            'id', 'company', 'name', 'description', 'priority', 'status', 'due_date',
            'preferred_window', 'preferred_day', 'preferred_day_name',
            'is_recurring', 'required_people', 'duration_hours', 'skills', 'skills_names',
            'project', 'project_name', 'department', 'department_name',
            'employee', 'employee_name', 'assigned_to_me'
        ]

    def get_skills_names(self, obj):
        return [s.name for s in obj.skills.all()]

    def get_employee_name(self, obj):
        if not obj.employee:
            return None
        return obj.employee.user.get_full_name() or obj.employee.user.email

    def get_assigned_to_me(self, obj):
        request = self.context.get('request') if self.context else None
        if not request or not getattr(request, 'user', None) or not request.user.is_authenticated:
            return False
        return bool(obj.employee and obj.employee.user_id == request.user.pk)

    def validate(self, attrs):
        company = attrs.get('company', getattr(self.instance, 'company', None))
        if not company and not self.instance:
            dept = attrs.get('department')
            proj = attrs.get('project')
            company = (dept.company if dept else None) or (proj.company if proj else None) or _request_company(self.context)
            if company:
                attrs['company'] = company
            else:
                raise serializers.ValidationError({'company': 'Company is required.'})
        skills = attrs.get('skills')
        if company and skills:
            invalid_skills = [s for s in skills if s.company_id != company.pk]
            if invalid_skills:
                raise serializers.ValidationError(
                    {'skills': 'All assigned skills must belong to the task company.'}
                )
        return attrs


class ScheduleSerializer(serializers.ModelSerializer):
    employee_name = serializers.SerializerMethodField()
    department_name = serializers.SerializerMethodField()
    task_required_people = serializers.SerializerMethodField()
    company = serializers.PrimaryKeyRelatedField(queryset=Company.objects.all(), required=False, allow_null=True)
    department = serializers.PrimaryKeyRelatedField(queryset=Department.objects.all(), required=False, allow_null=True)

    class Meta:
        model = Schedule
        fields = ['id', 'company', 'department', 'department_name', 'task', 'task_name', 'employee', 'employee_name', 'shift_date', 'start_time',
                  'end_time', 'status', 'notes', 'task_required_people', 'created_at', 'modified_at']
        read_only_fields = ['created_at', 'modified_at']
        extra_kwargs = {
            'employee': {'required': True, 'allow_null': True},
        }

    def get_employee_name(self, obj):
        if not obj.employee:
            return None
        return obj.employee.user.get_full_name() or obj.employee.user.email

    def get_department_name(self, obj):
        if obj.department:
            return obj.department.name
        if obj.employee and obj.employee.department:
            return obj.employee.department.name
        if obj.task and obj.task.department:
            return obj.task.department.name
        return None

    def get_task_required_people(self, obj):
        if obj.task:
            return obj.task.required_people
        return None

    def to_representation(self, instance):
        ret = super().to_representation(instance)
        if not ret.get('task_name') and instance.task:
            ret['task_name'] = instance.task.name
        if ret.get('department') is None:
            if instance.department_id:
                ret['department'] = instance.department_id
            elif instance.employee and instance.employee.department_id:
                ret['department'] = instance.employee.department_id
            elif instance.task and instance.task.department_id:
                ret['department'] = instance.task.department_id
        if ret.get('company') is None:
            if instance.company_id:
                ret['company'] = instance.company_id
            elif instance.task and instance.task.company_id:
                ret['company'] = instance.task.company_id
            elif instance.employee and instance.employee.company_id:
                ret['company'] = instance.employee.company_id
        return ret

    def validate_task_name(self, value):
        if not value.strip():
            raise serializers.ValidationError('task_name cannot be blank.')
        return value.strip()

    def validate(self, attrs):
        # On partial updates fall back to the stored values for fields that weren't sent.
        def current(name):
            return attrs.get(name, getattr(self.instance, name, None))

        start, end = current('start_time'), current('end_time')
        if start and end and end <= start:
            raise serializers.ValidationError(
                {'end_time': 'end_time must be after start_time (overnight shifts are not supported).'})

        employee, day, status = current('employee'), current('shift_date'), current('status')
        if employee and day and start and end and status != Schedule.Status.CANCELLED:
            clashes = Schedule.objects.filter(
                employee__user=employee.user, shift_date=day, start_time__lt=end, end_time__gt=start,
            ).exclude(status=Schedule.Status.CANCELLED)
            if self.instance:
                clashes = clashes.exclude(pk=self.instance.pk)
            clash = clashes.first()
            if clash:
                raise serializers.ValidationError(
                    f'Overlaps existing schedule #{clash.pk} for this employee '
                    f'({clash.start_time:%H:%M}-{clash.end_time:%H:%M} on {clash.shift_date}).')

        task = current('task')
        if task and employee and status != Schedule.Status.CANCELLED and day and start and end:
            existing = Schedule.objects.filter(
                task=task, shift_date=day, start_time=start, end_time=end, employee__isnull=False
            ).exclude(status=Schedule.Status.CANCELLED)
            if self.instance:
                existing = existing.exclude(pk=self.instance.pk)
            if existing.count() >= task.required_people:
                raise serializers.ValidationError(
                    f'Cannot add more than {task.required_people} employee(s) to this schedule (headcount required by task).'
                )

        return attrs


class CompatibilityScoreSerializer(serializers.ModelSerializer):
    employee_a_name = serializers.SerializerMethodField()
    employee_b_name = serializers.SerializerMethodField()

    class Meta:
        model = CompatibilityScore
        fields = ['id', 'employee_a', 'employee_a_name', 'employee_b', 'employee_b_name', 'score', 'rated_by']
        read_only_fields = ['rated_by']
        validators = []  # the pair is normalised and checked for duplicates in validate() below

    @staticmethod
    def _name(employee):
        return employee.user.get_full_name() or employee.user.email

    def get_employee_a_name(self, obj):
        return self._name(obj.employee_a)

    def get_employee_b_name(self, obj):
        return self._name(obj.employee_b)

    def validate(self, attrs):
        a = attrs.get('employee_a', getattr(self.instance, 'employee_a', None))
        b = attrs.get('employee_b', getattr(self.instance, 'employee_b', None))
        if a and b:
            if a.pk == b.pk or a.user_id == b.user_id:
                raise serializers.ValidationError('An employee cannot be rated against themselves.')
            if a.company_id != b.company_id:
                raise serializers.ValidationError('Both employees must belong to the same company.')
            if a.pk > b.pk:  # store the pair in a fixed order
                a, b = b, a
            attrs['employee_a'], attrs['employee_b'] = a, b

            duplicates = CompatibilityScore.objects.filter(employee_a=a, employee_b=b)
            if self.instance:
                duplicates = duplicates.exclude(pk=self.instance.pk)
                if (a.pk, b.pk) != (self.instance.employee_a_id, self.instance.employee_b_id):
                    raise serializers.ValidationError(
                        'The pair of employees cannot be changed. Delete this rating and create a new one.')
            if duplicates.exists():
                raise serializers.ValidationError(
                    f'This pair already has a rating (#{duplicates.first().pk}). Update it instead.')
        return attrs


def employee_display_name(employee):
    return employee.user.get_full_name() or employee.user.email


class AvailabilitySlotSerializer(serializers.ModelSerializer):
    employee_name = serializers.SerializerMethodField()
    day_name = serializers.CharField(source='get_day_of_week_display', read_only=True)

    class Meta:
        model = AvailabilitySlot
        fields = ['id', 'employee', 'employee_name', 'day_of_week', 'day_name', 'start_time', 'end_time']

    def get_employee_name(self, obj):
        return employee_display_name(obj.employee)

    def validate(self, attrs):
        def current(name):
            return attrs.get(name, getattr(self.instance, name, None))

        employee, day = current('employee'), current('day_of_week')
        start, end = current('start_time'), current('end_time')
        if start and end and end <= start:
            raise serializers.ValidationError(
                {'end_time': 'end_time must be after start_time (overnight slots are not supported).'})
        if employee and day is not None and start and end:
            clashes = AvailabilitySlot.objects.filter(
                employee=employee, day_of_week=day, start_time__lt=end, end_time__gt=start)
            if self.instance:
                clashes = clashes.exclude(pk=self.instance.pk)
            clash = clashes.first()
            if clash:
                raise serializers.ValidationError(
                    f'Overlaps existing availability slot #{clash.pk} for this employee '
                    f'({clash.start_time:%H:%M}-{clash.end_time:%H:%M}).')
        return attrs


class TimeOffRequestSerializer(serializers.ModelSerializer):
    employee_name = serializers.SerializerMethodField()

    class Meta:
        model = TimeOffRequest
        fields = ['id', 'employee', 'employee_name', 'start_date', 'end_date', 'reason', 'status',
                  'requested_at']
        read_only_fields = ['requested_at']

    def get_employee_name(self, obj):
        return employee_display_name(obj.employee)

    def validate(self, attrs):
        def current(name):
            return attrs.get(name, getattr(self.instance, name, None))

        if self.instance is None and attrs.get('status', TimeOffRequest.Status.PENDING) != TimeOffRequest.Status.PENDING:
            raise serializers.ValidationError({'status': 'New requests always start as "pending".'})

        employee, start, end = current('employee'), current('start_date'), current('end_date')
        status = current('status') or TimeOffRequest.Status.PENDING
        if start and end and end < start:
            raise serializers.ValidationError({'end_date': 'end_date cannot be before start_date.'})
        if employee and start and end and status != TimeOffRequest.Status.DENIED:
            clashes = TimeOffRequest.objects.filter(
                employee=employee, start_date__lte=end, end_date__gte=start,
            ).exclude(status=TimeOffRequest.Status.DENIED)
            if self.instance:
                clashes = clashes.exclude(pk=self.instance.pk)
            clash = clashes.first()
            if clash:
                raise serializers.ValidationError(
                    f'Overlaps existing time-off request #{clash.pk} ({clash.start_date} to {clash.end_date}, '
                    f'{clash.status}).')
        return attrs


class ProjectSerializer(serializers.ModelSerializer):
    department_name = serializers.CharField(source='department.name', read_only=True, allow_null=True)
    can_edit = serializers.SerializerMethodField()
    tasks = TaskSerializer(many=True, read_only=True)
    task_counts = serializers.SerializerMethodField()

    class Meta:
        model = Project
        fields = ['id', 'company', 'department', 'department_name', 'name', 'description', 'priority',
                  'is_active', 'can_edit', 'tasks', 'task_counts', 'created_at', 'modified_at']
        read_only_fields = ['created_at', 'modified_at']

    def get_can_edit(self, obj):
        request = self.context.get('request') if self.context else None
        if not request or not getattr(request, 'user', None) or not request.user.is_authenticated:
            return False
        prof = request.user.employee_profiles.filter(company_id=obj.company_id).first()
        if not prof:
            return False
        return prof.role in [EmployeeProfile.Role.CEO, EmployeeProfile.Role.MANAGER]

    def get_task_counts(self, obj):
        all_tasks = list(obj.tasks.all())
        return {
            'total': len(all_tasks),
            'done': sum(1 for t in all_tasks if t.status == Task.Status.DONE),
        }

    def validate_name(self, value):
        if not value.strip():
            raise serializers.ValidationError('name cannot be blank.')
        return value.strip()

    def validate(self, attrs):
        company = attrs.get('company', getattr(self.instance, 'company', None))
        department = attrs.get('department', getattr(self.instance, 'department', None))
        if company and department and department.company_id != company.pk:
            raise serializers.ValidationError({'department': 'Department does not belong to this company.'})
        return attrs


class GenerateShiftsSerializer(serializers.Serializer):
    company_id = serializers.IntegerField(required=True)
    week_start = serializers.DateField(required=True)
    department_id = serializers.IntegerField(required=False, allow_null=True, default=None)
    clear_existing = serializers.BooleanField(required=False, default=False)

    def validate_company_id(self, value):
        if not Company.objects.filter(pk=value).exists():
            raise serializers.ValidationError(f"Company #{value} does not exist.")
        return value

    def validate(self, attrs):
        dept_id = attrs.get('department_id')
        comp_id = attrs.get('company_id')
        if dept_id:
            if not Department.objects.filter(pk=dept_id, company_id=comp_id).exists():
                raise serializers.ValidationError(
                    {'department_id': 'Department does not exist or does not belong to this company.'}
                )
        return attrs


class JoinCodeSerializer(serializers.ModelSerializer):
    uses_count = serializers.SerializerMethodField()
    created_by_name = serializers.SerializerMethodField()

    class Meta:
        model = JoinCode
        fields = [
            'id', 'company', 'code', 'role', 'is_active',
            'uses_count', 'created_by', 'created_by_name', 'created_at'
        ]
        read_only_fields = ['id', 'company', 'code', 'created_by', 'created_at']

    def get_uses_count(self, obj):
        annotated = getattr(obj, 'uses_count_val', None)
        if annotated is not None:
            return annotated
        return obj.requests.values('user_id').distinct().count()

    def get_created_by_name(self, obj):
        if not obj.created_by:
            return None
        return obj.created_by.get_full_name() or obj.created_by.email


class JoinRequestSerializer(serializers.ModelSerializer):
    user_name = serializers.SerializerMethodField()
    user_email = serializers.EmailField(source='user.email', read_only=True)
    company_name = serializers.CharField(source='company.name', read_only=True)
    code_value = serializers.SerializerMethodField()
    requested_role = serializers.SerializerMethodField()

    class Meta:
        model = JoinRequest
        fields = [
            'id', 'user', 'user_name', 'user_email', 'company', 'company_name',
            'join_code', 'code_value', 'requested_role', 'status',
            'reviewed_by', 'created_at', 'resolved_at'
        ]
        read_only_fields = fields

    def get_user_name(self, obj):
        return obj.user.get_full_name() or obj.user.email

    def get_code_value(self, obj):
        return obj.join_code.code if obj.join_code else None

    def get_requested_role(self, obj):
        return obj.join_code.role if obj.join_code else EmployeeProfile.Role.EMPLOYEE



class AssignShiftsSerializer(serializers.Serializer):
    company_id = serializers.IntegerField(required=False, allow_null=True, default=None)
    week_start = serializers.DateField(required=True)
    department_id = serializers.IntegerField(required=False, allow_null=True, default=None)
    forced_groups = serializers.ListField(
        child=serializers.ListField(child=serializers.IntegerField()),
        required=False,
        default=list,
    )

    def validate_company_id(self, value):
        if value is not None and not Company.objects.filter(pk=value).exists():
            raise serializers.ValidationError(f"Company #{value} does not exist.")
        return value

    def validate(self, attrs):
        dept_id = attrs.get('department_id')
        comp_id = attrs.get('company_id')
        if not comp_id and dept_id:
            dept = Department.objects.filter(pk=dept_id).first()
            if dept:
                comp_id = dept.company_id
                attrs['company_id'] = comp_id
        if not comp_id and self.context.get('request') and self.context['request'].user.is_authenticated:
            prof = getattr(self.context['request'].user, 'employee_profiles', None)
            if prof and prof.exists():
                comp_id = prof.first().company_id
                attrs['company_id'] = comp_id
        if not comp_id:
            first_c = Company.objects.first()
            if first_c:
                comp_id = first_c.id
                attrs['company_id'] = comp_id

        if not comp_id or not Company.objects.filter(pk=comp_id).exists():
            raise serializers.ValidationError({'company_id': 'Company does not exist.'})

        if dept_id:
            if not Department.objects.filter(pk=dept_id, company_id=comp_id).exists():
                raise serializers.ValidationError(
                    {'department_id': 'Department does not exist or does not belong to this company.'}
                )
        return attrs


class JoinCodeSerializer(serializers.ModelSerializer):
    uses_count = serializers.SerializerMethodField()
    created_by_name = serializers.SerializerMethodField()

    class Meta:
        model = JoinCode
        fields = [
            'id', 'company', 'code', 'role', 'is_active',
            'uses_count', 'created_by', 'created_by_name', 'created_at'
        ]
        read_only_fields = ['id', 'company', 'code', 'created_by', 'created_at']

    def get_uses_count(self, obj):
        annotated = getattr(obj, 'uses_count_val', None)
        if annotated is not None:
            return annotated
        return obj.requests.values('user_id').distinct().count()

    def get_created_by_name(self, obj):
        if not obj.created_by:
            return None
        return obj.created_by.get_full_name() or obj.created_by.email


class JoinRequestSerializer(serializers.ModelSerializer):
    user_name = serializers.SerializerMethodField()
    user_email = serializers.EmailField(source='user.email', read_only=True)
    company_name = serializers.CharField(source='company.name', read_only=True)
    code_value = serializers.SerializerMethodField()
    requested_role = serializers.SerializerMethodField()

    class Meta:
        model = JoinRequest
        fields = [
            'id', 'user', 'user_name', 'user_email', 'company', 'company_name',
            'join_code', 'code_value', 'requested_role', 'status',
            'reviewed_by', 'created_at', 'resolved_at'
        ]
        read_only_fields = fields

    def get_user_name(self, obj):
        return obj.user.get_full_name() or obj.user.email

    def get_code_value(self, obj):
        return obj.join_code.code if obj.join_code else None

    def get_requested_role(self, obj):
        return obj.join_code.role if obj.join_code else EmployeeProfile.Role.EMPLOYEE

