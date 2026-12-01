import datetime
from decimal import Decimal
from django.core.management.base import BaseCommand
from django.db import transaction
from django.utils import timezone

from api.models import (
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
    SchedulePublication,
    Skill,
    Task,
    TimeOffRequest,
    User,
)
from api.services.shift_assigner import SmartShiftAssignerService
from api.services.shift_generator import ShiftGeneratorService
from api.views import _generate_unique_join_code


class Command(BaseCommand):
    help = 'Seed realistic dummy demo data (users, company, hours, departments, skills, projects, tasks, availability, shifts, and invite codes).'

    def add_arguments(self, parser):
        parser.add_argument(
            '--reset',
            action='store_true',
            help='Delete all existing non-admin data in the database before seeding fresh demo data.',
        )
        parser.add_argument(
            '--password',
            default='demo123',
            help='Shared easy password for all seeded demo accounts (default: demo123).',
        )

    def _wipe_non_admin_data(self):
        # Order respects ForeignKey on_delete=PROTECT (e.g. EmployeeProfile -> Department)
        SchedulePublication.objects.all().delete()
        Schedule.objects.all().delete()
        TimeOffRequest.objects.all().delete()
        AvailabilitySlot.objects.all().delete()
        CompatibilityScore.objects.all().delete()
        JoinRequest.objects.all().delete()
        JoinCode.objects.all().delete()
        Task.objects.all().delete()
        Project.objects.all().delete()
        Skill.objects.all().delete()
        CompanyHours.objects.all().delete()
        EmployeeProfile.objects.all().delete()
        Department.objects.all().delete()
        Company.objects.all().delete()
        User.objects.filter(is_superuser=False, is_staff=False).delete()

    def _upsert_user(self, email, username, first_name, last_name, dob, password):
        user, created = User.objects.get_or_create(
            email=email,
            defaults={
                'username': username,
                'first_name': first_name,
                'last_name': last_name,
                'date_of_birth': dob,
            },
        )
        if not created:
            user.username = username
            user.first_name = first_name
            user.last_name = last_name
            user.date_of_birth = dob
        user.set_password(password)
        user.save()
        return user

    def handle(self, *args, **options):
        reset = options['reset']
        password = options['password']

        today = timezone.localdate()
        current_monday = today - datetime.timedelta(days=today.weekday())
        next_monday = current_monday + datetime.timedelta(days=7)
        minor_dob = datetime.date(today.year - 17, 6, 15)

        with transaction.atomic():
            if reset:
                self._wipe_non_admin_data()
                self.stdout.write(self.style.WARNING('Cleared all existing non-admin database records.'))

            # 1. Company & Per-Day Operating Hours
            company, _ = Company.objects.get_or_create(name='Northstar Retail & Logistics')
            ch, _ = CompanyHours.objects.get_or_create(company=company)
            ch.monday_start, ch.monday_end = datetime.time(8, 0), datetime.time(18, 0)
            ch.tuesday_start, ch.tuesday_end = datetime.time(8, 0), datetime.time(18, 0)
            ch.wednesday_start, ch.wednesday_end = datetime.time(8, 0), datetime.time(18, 0)
            ch.thursday_start, ch.thursday_end = datetime.time(8, 0), datetime.time(18, 0)
            ch.friday_start, ch.friday_end = datetime.time(8, 0), datetime.time(16, 0)
            ch.saturday_start, ch.saturday_end = datetime.time(9, 0), datetime.time(14, 0)
            ch.sunday_start, ch.sunday_end = None, None
            ch.save()

            # 2. Departments
            dept_ops, _ = Department.objects.get_or_create(company=company, name='Operations')
            dept_wh, _ = Department.objects.get_or_create(company=company, name='Warehouse')
            dept_fd, _ = Department.objects.get_or_create(company=company, name='Front Desk')

            # 3. Skills
            skill_defs = [
                ('Forklift', 'Certified pallet & forklift operation'),
                ('Cash Register', 'POS checkout and end-of-day drawer reconciliation'),
                ('First Aid', 'CPR & workplace safety certified'),
                ('Customer Service', 'Front-desk guest assistance and returns'),
                ('Inventory Audit', 'Cycle counts and stock verification'),
                ('Heavy Equipment', 'Specialized maintenance equipment (unassigned demo gap)'),
            ]
            skills = {}
            for sname, sdesc in skill_defs:
                sk, _ = Skill.objects.update_or_create(
                    company=company, name=sname, defaults={'description': sdesc}
                )
                skills[sname] = sk

            # 4. Demo Users & Employees
            roster_specs = [
                {
                    'email': 'alice@demo.com', 'username': 'alice', 'first': 'Alice', 'last': 'Chen',
                    'dob': datetime.date(1988, 4, 12), 'role': EmployeeProfile.Role.CEO,
                    'dept': dept_ops, 'position': 'General Manager',
                    'pay': Decimal('48.00'), 'prod': Decimal('9.50'), 'max_h': Decimal('40.0'),
                    'skills': ['First Aid', 'Customer Service'], 'unavail': [],
                },
                {
                    'email': 'bob@demo.com', 'username': 'bob', 'first': 'Bob', 'last': 'Miller',
                    'dob': datetime.date(1990, 7, 21), 'role': EmployeeProfile.Role.MANAGER,
                    'dept': dept_wh, 'position': 'Warehouse Manager',
                    'pay': Decimal('36.00'), 'prod': Decimal('9.00'), 'max_h': Decimal('40.0'),
                    'skills': ['Forklift', 'Inventory Audit', 'First Aid'], 'unavail': [],
                },
                {
                    'email': 'charlie@demo.com', 'username': 'charlie', 'first': 'Charlie', 'last': 'Davis',
                    'dob': datetime.date(1995, 2, 10), 'role': EmployeeProfile.Role.EMPLOYEE,
                    'dept': dept_wh, 'position': 'Logistics Specialist',
                    'pay': Decimal('26.50'), 'prod': Decimal('8.80'), 'max_h': Decimal('40.0'),
                    'skills': ['Forklift', 'Inventory Audit'], 'unavail': [3],
                },
                {
                    'email': 'diana@demo.com', 'username': 'diana', 'first': 'Diana', 'last': 'Lopez',
                    'dob': datetime.date(1997, 9, 5), 'role': EmployeeProfile.Role.EMPLOYEE,
                    'dept': dept_fd, 'position': 'Senior Cashier',
                    'pay': Decimal('24.00'), 'prod': Decimal('9.20'), 'max_h': Decimal('40.0'),
                    'skills': ['Cash Register', 'Customer Service', 'First Aid'], 'unavail': [5],
                },
                {
                    'email': 'evan@demo.com', 'username': 'evan', 'first': 'Evan', 'last': 'Brooks',
                    'dob': datetime.date(1999, 11, 18), 'role': EmployeeProfile.Role.EMPLOYEE,
                    'dept': dept_ops, 'position': 'Operations Associate',
                    'pay': Decimal('22.50'), 'prod': Decimal('7.80'), 'max_h': Decimal('40.0'),
                    'skills': ['Cash Register', 'Customer Service'], 'unavail': [],
                },
                {
                    'email': 'fiona@demo.com', 'username': 'fiona', 'first': 'Fiona', 'last': 'Patel',
                    'dob': minor_dob, 'role': EmployeeProfile.Role.EMPLOYEE,
                    'dept': dept_fd, 'position': 'Weekend Cashier',
                    'pay': Decimal('18.50'), 'prod': Decimal('8.10'), 'max_h': Decimal('20.0'),
                    'skills': ['Customer Service'], 'unavail': [0, 1, 2, 3],
                },
                # Additional Operations staff for rich scheduling & compatibility demos
                {
                    'email': 'grace@demo.com', 'username': 'grace', 'first': 'Grace', 'last': 'Hall',
                    'dob': datetime.date(1992, 5, 19), 'role': EmployeeProfile.Role.EMPLOYEE,
                    'dept': dept_ops, 'position': 'Operations Lead',
                    'pay': Decimal('30.00'), 'prod': Decimal('9.10'), 'max_h': Decimal('40.0'),
                    'skills': ['First Aid', 'Customer Service', 'Inventory Audit'], 'unavail': [],
                },
                {
                    'email': 'henry@demo.com', 'username': 'henry', 'first': 'Henry', 'last': 'Ortiz',
                    'dob': datetime.date(1994, 3, 28), 'role': EmployeeProfile.Role.EMPLOYEE,
                    'dept': dept_ops, 'position': 'Logistics Coordinator',
                    'pay': Decimal('27.50'), 'prod': Decimal('8.60'), 'max_h': Decimal('40.0'),
                    'skills': ['Forklift', 'Inventory Audit', 'First Aid'], 'unavail': [5],
                },
                {
                    'email': 'iris@demo.com', 'username': 'iris', 'first': 'Iris', 'last': 'Chang',
                    'dob': datetime.date(1996, 10, 9), 'role': EmployeeProfile.Role.EMPLOYEE,
                    'dept': dept_ops, 'position': 'Floor Specialist',
                    'pay': Decimal('25.00'), 'prod': Decimal('8.90'), 'max_h': Decimal('40.0'),
                    'skills': ['Cash Register', 'Customer Service', 'Inventory Audit'], 'unavail': [1],
                },
                {
                    'email': 'liam@demo.com', 'username': 'liam', 'first': 'Liam', 'last': 'Foster',
                    'dob': datetime.date(1998, 1, 14), 'role': EmployeeProfile.Role.EMPLOYEE,
                    'dept': dept_ops, 'position': 'Operations Crew',
                    'pay': Decimal('23.00'), 'prod': Decimal('8.20'), 'max_h': Decimal('40.0'),
                    'skills': ['Forklift', 'Inventory Audit', 'Customer Service'], 'unavail': [0],
                },
            ]

            profiles = {}
            for spec in roster_specs:
                u = self._upsert_user(
                    spec['email'], spec['username'], spec['first'], spec['last'], spec['dob'], password
                )
                prof, _ = EmployeeProfile.objects.update_or_create(
                    user=u,
                    company=company,
                    defaults={
                        'department': spec['dept'],
                        'role': spec['role'],
                        'position': spec['position'],
                        'pay_rate': spec['pay'],
                        'productivity_score': spec['prod'],
                        'max_weekly_hours': spec['max_h'],
                        'unavailable_days': spec['unavail'],
                    },
                )
                prof.skills.set([skills[s] for s in spec['skills']])
                profiles[spec['username']] = prof

            # Unjoined user ready to test joining a company live via JoinCode
            sam_user = self._upsert_user(
                'sam@demo.com', 'sam', 'Sam', 'Taylor', datetime.date(2000, 1, 25), password
            )
            EmployeeProfile.objects.filter(user=sam_user).delete()
            JoinRequest.objects.filter(user=sam_user, status=JoinRequest.Status.PENDING).delete()

            # Pending join user who already redeemed the employee invite code
            jordan_user = self._upsert_user(
                'jordan@demo.com', 'jordan', 'Jordan', 'Vance', datetime.date(1998, 8, 14), password
            )
            EmployeeProfile.objects.filter(user=jordan_user).delete()

            # 5. Realistic Active Join Codes (Employee & Manager)
            alice_user = profiles['alice'].user
            emp_code = JoinCode.objects.filter(
                company=company, role=EmployeeProfile.Role.EMPLOYEE, is_active=True
            ).first()
            if not emp_code:
                emp_code = JoinCode.objects.create(
                    company=company,
                    code=_generate_unique_join_code(),
                    role=EmployeeProfile.Role.EMPLOYEE,
                    is_active=True,
                    created_by=alice_user,
                )

            mgr_code = JoinCode.objects.filter(
                company=company, role=EmployeeProfile.Role.MANAGER, is_active=True
            ).first()
            if not mgr_code:
                mgr_code = JoinCode.objects.create(
                    company=company,
                    code=_generate_unique_join_code(),
                    role=EmployeeProfile.Role.MANAGER,
                    is_active=True,
                    created_by=alice_user,
                )

            if not JoinRequest.objects.filter(user=jordan_user, company=company, status=JoinRequest.Status.PENDING).exists():
                JoinRequest.objects.create(
                    user=jordan_user,
                    company=company,
                    join_code=emp_code,
                    status=JoinRequest.Status.PENDING,
                )

            # 6. Availability Slots (includes wide slots & closed-day slot to demonstrate clamping)
            avail_specs = [
                # Charlie: wide Mon (06-19), Wed (08-18), wide Fri (08-18 vs 08-16 open), closed Sun (10-14)
                (profiles['charlie'], 0, datetime.time(6, 0), datetime.time(19, 0)),
                (profiles['charlie'], 2, datetime.time(8, 0), datetime.time(18, 0)),
                (profiles['charlie'], 4, datetime.time(8, 0), datetime.time(18, 0)),
                (profiles['charlie'], 6, datetime.time(10, 0), datetime.time(14, 0)),
                # Diana: Mon-Fri 08:00-17:00
                (profiles['diana'], 0, datetime.time(8, 0), datetime.time(17, 0)),
                (profiles['diana'], 1, datetime.time(8, 0), datetime.time(17, 0)),
                (profiles['diana'], 2, datetime.time(8, 0), datetime.time(17, 0)),
                (profiles['diana'], 3, datetime.time(8, 0), datetime.time(17, 0)),
                (profiles['diana'], 4, datetime.time(8, 0), datetime.time(17, 0)),
                # Evan: Tue-Sat 08:00-18:00
                (profiles['evan'], 1, datetime.time(8, 0), datetime.time(18, 0)),
                (profiles['evan'], 2, datetime.time(8, 0), datetime.time(18, 0)),
                (profiles['evan'], 3, datetime.time(8, 0), datetime.time(18, 0)),
                (profiles['evan'], 4, datetime.time(8, 0), datetime.time(18, 0)),
                (profiles['evan'], 5, datetime.time(9, 0), datetime.time(14, 0)),
                # Fiona (minor): Fri afternoon + Saturday
                (profiles['fiona'], 4, datetime.time(12, 0), datetime.time(16, 0)),
                (profiles['fiona'], 5, datetime.time(9, 0), datetime.time(14, 0)),
                # Grace (Operations): Mon-Sat full operating hours
                (profiles['grace'], 0, datetime.time(8, 0), datetime.time(18, 0)),
                (profiles['grace'], 1, datetime.time(8, 0), datetime.time(18, 0)),
                (profiles['grace'], 2, datetime.time(8, 0), datetime.time(18, 0)),
                (profiles['grace'], 3, datetime.time(8, 0), datetime.time(18, 0)),
                (profiles['grace'], 4, datetime.time(8, 0), datetime.time(16, 0)),
                (profiles['grace'], 5, datetime.time(9, 0), datetime.time(14, 0)),
                # Henry (Operations): Mon-Thu 08:00-17:00, Fri 08:00-16:00
                (profiles['henry'], 0, datetime.time(8, 0), datetime.time(17, 0)),
                (profiles['henry'], 1, datetime.time(8, 0), datetime.time(17, 0)),
                (profiles['henry'], 2, datetime.time(8, 0), datetime.time(17, 0)),
                (profiles['henry'], 3, datetime.time(8, 0), datetime.time(17, 0)),
                (profiles['henry'], 4, datetime.time(8, 0), datetime.time(16, 0)),
                # Iris (Operations): Mon, Wed-Sat
                (profiles['iris'], 0, datetime.time(9, 0), datetime.time(18, 0)),
                (profiles['iris'], 2, datetime.time(8, 0), datetime.time(18, 0)),
                (profiles['iris'], 3, datetime.time(8, 0), datetime.time(18, 0)),
                (profiles['iris'], 4, datetime.time(8, 0), datetime.time(16, 0)),
                (profiles['iris'], 5, datetime.time(9, 0), datetime.time(14, 0)),
                # Liam (Operations): Tue-Sat
                (profiles['liam'], 1, datetime.time(8, 0), datetime.time(18, 0)),
                (profiles['liam'], 2, datetime.time(8, 0), datetime.time(18, 0)),
                (profiles['liam'], 3, datetime.time(8, 0), datetime.time(18, 0)),
                (profiles['liam'], 4, datetime.time(8, 0), datetime.time(16, 0)),
                (profiles['liam'], 5, datetime.time(9, 0), datetime.time(14, 0)),
            ]
            for emp_prof, dow, st, et in avail_specs:
                AvailabilitySlot.objects.get_or_create(
                    employee=emp_prof, day_of_week=dow, start_time=st, end_time=et
                )

            # 7. Time-Off Requests
            TimeOffRequest.objects.get_or_create(
                employee=profiles['evan'],
                start_date=next_monday + datetime.timedelta(days=2),
                end_date=next_monday + datetime.timedelta(days=3),
                defaults={'reason': 'Family travel', 'status': TimeOffRequest.Status.PENDING},
            )
            TimeOffRequest.objects.get_or_create(
                employee=profiles['diana'],
                start_date=next_monday + datetime.timedelta(days=1),
                end_date=next_monday + datetime.timedelta(days=1),
                defaults={'reason': 'Dentist appointment', 'status': TimeOffRequest.Status.APPROVED},
            )

            # 8. Pairwise Compatibility Scores
            compat_pairs = [
                ('charlie', 'diana', Decimal('9.50')),
                ('diana', 'evan', Decimal('8.50')),
                ('charlie', 'evan', Decimal('4.50')),
                ('bob', 'charlie', Decimal('9.00')),
                ('diana', 'fiona', Decimal('8.00')),
                ('alice', 'bob', Decimal('9.20')),
                ('grace', 'iris', Decimal('9.60')),
                ('grace', 'evan', Decimal('8.80')),
                ('henry', 'liam', Decimal('9.10')),
                ('alice', 'grace', Decimal('9.40')),
                ('henry', 'iris', Decimal('7.50')),
                ('evan', 'liam', Decimal('5.00')),
            ]
            for a_key, b_key, score in compat_pairs:
                ea, eb = profiles[a_key], profiles[b_key]
                lo, hi = (ea, eb) if ea.pk < eb.pk else (eb, ea)
                CompatibilityScore.objects.update_or_create(
                    employee_a=lo, employee_b=hi, defaults={'score': score, 'rated_by': alice_user}
                )

            # 9. Projects & Tasks with Required Skills
            proj_launch, _ = Project.objects.update_or_create(
                company=company,
                name='Holiday Store Launch',
                defaults={
                    'department': dept_ops,
                    'description': 'Prepare storefront checkout lanes, customer desk, and safety audit.',
                    'priority': Project.Priority.HIGH,
                    'is_active': True,
                },
            )
            proj_warehouse, _ = Project.objects.update_or_create(
                company=company,
                name='Warehouse Q4 Restock',
                defaults={
                    'department': dept_wh,
                    'description': 'Receive incoming pallet shipments and complete inventory cycle counts.',
                    'priority': Project.Priority.MEDIUM,
                    'is_active': True,
                },
            )
            proj_ops, _ = Project.objects.update_or_create(
                company=company,
                name='Operations Readiness',
                defaults={
                    'department': dept_ops,
                    'description': 'Multi-person daily floor resets, dock coordination, and end-of-week audits.',
                    'priority': Project.Priority.HIGH,
                    'is_active': True,
                },
            )

            task_specs = [
                {
                    'name': 'Morning Register Prep', 'project': proj_launch, 'dept': dept_fd,
                    'desc': 'Open registers, verify float, and handle morning customer queue.',
                    'priority': Project.Priority.HIGH, 'status': Task.Status.IN_PROGRESS,
                    'due_date': current_monday + datetime.timedelta(days=4),
                    'window': Task.PreferredWindow.BEGINNING_OF_DAY, 'day': 0,
                    'dur': Decimal('4.00'), 'people': 1, 'emp': profiles['diana'],
                    'skills': ['Cash Register', 'Customer Service'],
                },
                {
                    'name': 'Customer Desk Coverage', 'project': proj_launch, 'dept': dept_fd,
                    'desc': 'Staff front service counter for returns and pickups (2-person team).',
                    'priority': Project.Priority.MEDIUM, 'status': Task.Status.TODO,
                    'due_date': current_monday + datetime.timedelta(days=5),
                    'window': Task.PreferredWindow.MID_DAY, 'day': 5,
                    'dur': Decimal('4.00'), 'people': 2, 'emp': None,
                    'skills': ['Customer Service'],
                },
                {
                    'name': 'Safety & First Aid Audit', 'project': proj_launch, 'dept': dept_ops,
                    'desc': 'Inspect first-aid kits, emergency exits, and compliance signage.',
                    'priority': Project.Priority.HIGH, 'status': Task.Status.TODO,
                    'due_date': current_monday + datetime.timedelta(days=3),
                    'window': Task.PreferredWindow.FLEXIBLE, 'day': 1,
                    'dur': Decimal('2.00'), 'people': 1, 'emp': None,
                    'skills': ['First Aid'],
                },
                {
                    'name': 'Pallet Receiving & Unload', 'project': proj_warehouse, 'dept': dept_wh,
                    'desc': 'Unload morning freight delivery and stage pallets in Zone B.',
                    'priority': Project.Priority.HIGH, 'status': Task.Status.IN_PROGRESS,
                    'due_date': current_monday,
                    'window': Task.PreferredWindow.BEGINNING_OF_DAY, 'day': 0,
                    'dur': Decimal('4.00'), 'people': 1, 'emp': profiles['charlie'],
                    'skills': ['Forklift'],
                },
                {
                    'name': 'Cycle Count Inventory', 'project': proj_warehouse, 'dept': dept_wh,
                    'desc': 'Reconcile aisle stock quantities against ERP inventory counts.',
                    'priority': Project.Priority.MEDIUM, 'status': Task.Status.TODO,
                    'due_date': current_monday + datetime.timedelta(days=2),
                    'window': Task.PreferredWindow.MID_DAY, 'day': 2,
                    'dur': Decimal('3.00'), 'people': 1, 'emp': None,
                    'skills': ['Inventory Audit'],
                },
                {
                    'name': 'HVAC Maintenance Check', 'project': proj_launch, 'dept': dept_ops,
                    'desc': 'Requires Heavy Equipment skill (left open until an employee is certified).',
                    'priority': Project.Priority.LOW, 'status': Task.Status.TODO,
                    'due_date': current_monday + datetime.timedelta(days=4),
                    'window': Task.PreferredWindow.END_OF_DAY, 'day': 4,
                    'dur': Decimal('2.00'), 'people': 1, 'emp': None,
                    'skills': ['Heavy Equipment'],
                },
                # Rich Operations tasks for Smart Shift Generation & Assignment showcase
                {
                    'name': 'Store Opening Walkthrough', 'project': proj_ops, 'dept': dept_ops,
                    'desc': 'Open store perimeter, safety check, and prepare opening lanes (2-person team).',
                    'priority': Project.Priority.HIGH, 'status': Task.Status.IN_PROGRESS,
                    'due_date': current_monday,
                    'window': Task.PreferredWindow.BEGINNING_OF_DAY, 'day': 0,
                    'dur': Decimal('2.00'), 'people': 2, 'emp': None,
                    'skills': ['First Aid', 'Customer Service'],
                },
                {
                    'name': 'Morning Operations Briefing', 'project': proj_ops, 'dept': dept_ops,
                    'desc': 'Daily leadership handoff and shift priorities review.',
                    'priority': Project.Priority.MEDIUM, 'status': Task.Status.TODO,
                    'due_date': current_monday + datetime.timedelta(days=1),
                    'window': Task.PreferredWindow.BEGINNING_OF_DAY, 'day': 1,
                    'dur': Decimal('1.50'), 'people': 1, 'emp': profiles['grace'],
                    'skills': ['Customer Service'],
                },
                {
                    'name': 'Merchandise Floor Reset', 'project': proj_ops, 'dept': dept_ops,
                    'desc': 'Reconfigure promotional endcaps and seasonal signage (3-person team).',
                    'priority': Project.Priority.HIGH, 'status': Task.Status.TODO,
                    'due_date': current_monday + datetime.timedelta(days=1),
                    'window': Task.PreferredWindow.FLEXIBLE, 'day': 1,
                    'dur': Decimal('4.00'), 'people': 3, 'emp': None,
                    'skills': ['Customer Service'],
                },
                {
                    'name': 'Midweek Stock Replenishment', 'project': proj_ops, 'dept': dept_ops,
                    'desc': 'Pull reserve pallets onto floor and verify bin counts (2-person forklift crew).',
                    'priority': Project.Priority.HIGH, 'status': Task.Status.TODO,
                    'due_date': current_monday + datetime.timedelta(days=2),
                    'window': Task.PreferredWindow.MID_DAY, 'day': 2,
                    'dur': Decimal('3.00'), 'people': 2, 'emp': None,
                    'skills': ['Forklift', 'Inventory Audit'],
                },
                {
                    'name': 'Checkout Peak Backup', 'project': proj_ops, 'dept': dept_ops,
                    'desc': 'Support midday customer surge across express checkout lanes (2-person team).',
                    'priority': Project.Priority.MEDIUM, 'status': Task.Status.TODO,
                    'due_date': current_monday + datetime.timedelta(days=3),
                    'window': Task.PreferredWindow.MID_DAY, 'day': 3,
                    'dur': Decimal('3.00'), 'people': 2, 'emp': None,
                    'skills': ['Cash Register', 'Customer Service'],
                },
                {
                    'name': 'End-of-Week Audit & Close', 'project': proj_ops, 'dept': dept_ops,
                    'desc': 'Finalize Friday inventory count and close out Operations logs (2-person team).',
                    'priority': Project.Priority.HIGH, 'status': Task.Status.TODO,
                    'due_date': current_monday + datetime.timedelta(days=4),
                    'window': Task.PreferredWindow.END_OF_DAY, 'day': 4,
                    'dur': Decimal('3.00'), 'people': 2, 'emp': None,
                    'skills': ['Inventory Audit'],
                },
                {
                    'name': 'Saturday Floor Coverage', 'project': proj_ops, 'dept': dept_ops,
                    'desc': 'Full-day Saturday Operations coverage during weekend store hours (2-person team).',
                    'priority': Project.Priority.MEDIUM, 'status': Task.Status.TODO,
                    'due_date': current_monday + datetime.timedelta(days=5),
                    'window': Task.PreferredWindow.OPEN_TO_CLOSE, 'day': 5,
                    'dur': Decimal('5.00'), 'people': 2, 'emp': None,
                    'skills': ['Customer Service'],
                },
                {
                    'name': 'Vendor Dock Coordination', 'project': proj_ops, 'dept': dept_ops,
                    'desc': 'Flexible-day vendor staging and forklift loading support.',
                    'priority': Project.Priority.LOW, 'status': Task.Status.TODO,
                    'due_date': current_monday + datetime.timedelta(days=5),
                    'window': Task.PreferredWindow.FLEXIBLE, 'day': None,
                    'dur': Decimal('3.00'), 'people': 1, 'emp': None,
                    'skills': ['Forklift'],
                },
            ]

            for tspec in task_specs:
                t_obj, _ = Task.objects.update_or_create(
                    company=company,
                    name=tspec['name'],
                    defaults={
                        'project': tspec['project'],
                        'department': tspec['dept'],
                        'description': tspec['desc'],
                        'priority': tspec['priority'],
                        'status': tspec['status'],
                        'due_date': tspec['due_date'],
                        'preferred_window': tspec['window'],
                        'preferred_day': tspec['day'],
                        'is_recurring': False,
                        'duration_hours': tspec['dur'],
                        'required_people': tspec['people'],
                        'employee': tspec['emp'],
                    },
                )
                t_obj.skills.set([skills[s] for s in tspec['skills']])

            # 10. Pre-generate & auto-assign shifts for the current week (idempotent via clear_existing=True)
            ShiftGeneratorService(company=company, week_start=current_monday, clear_existing=True).generate()
            assign_res = SmartShiftAssignerService(company=company, week_start=current_monday).assign()

        # 11. Print Cheat Sheet
        self.stdout.write('')
        self.stdout.write(self.style.SUCCESS('=== ShiftWise Demo Data Seeded ==='))
        self.stdout.write(f'Company: {company.name} (id={company.id})')
        self.stdout.write(f'Week seeded: {current_monday} to {current_monday + datetime.timedelta(days=6)}')
        self.stdout.write(
            f'Current-week shifts: {assign_res["slots_filled"]} filled by smart assigner, '
            f'{assign_res["unfillable_slots"]} open (e.g. Heavy Equipment skill gap)'
        )
        self.stdout.write('')
        self.stdout.write(self.style.MIGRATE_HEADING(f'Demo Accounts (shared password: "{password}"):'))
        self.stdout.write(f'  {"Email":<20} {"Role":<16} {"Department":<13} {"Skills / Notes"}')
        self.stdout.write('  ' + '-' * 78)
        for spec in roster_specs:
            role_txt = dict(EmployeeProfile.Role.choices).get(spec['role'], spec['role'])
            note = ', '.join(spec['skills']) or 'None'
            if spec['username'] == 'fiona':
                note += ' (Under 18 / Minor)'
            self.stdout.write(f'  {spec["email"]:<20} {role_txt:<16} {spec["dept"].name:<13} {note}')
        self.stdout.write(f'  {"sam@demo.com":<20} {"Unjoined User":<16} {"-":<13} {"Ready to redeem an invite code on /join-company"}')
        self.stdout.write(f'  {"jordan@demo.com":<20} {"Pending Request":<16} {"-":<13} {"Already redeemed Employee code (awaiting approval)"}')
        self.stdout.write('')
        self.stdout.write(self.style.MIGRATE_HEADING('Active Company Invite Codes:'))
        self.stdout.write(f'  Employee Invite Code : {emp_code.code}')
        self.stdout.write(f'  Manager Invite Code  : {mgr_code.code}')
        self.stdout.write('')
