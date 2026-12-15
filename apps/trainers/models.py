from django.conf import settings
from django.db import models


STANDARD_SPECIALIZATIONS = (
    "Boxing",
    "HIIT",
    "Functional",
    "CrossFit",
    "Conditioning",
    "Flexibility",
    "Mobility",
    "Strength",
    "Weight Loss",
    "Yoga",
    "Hyrox",
)

DAY_ABBRS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")


class TrainerProfile(models.Model):
    """A trainer's public profile and capacity. The login is a user with role TRAINER."""

    class Status(models.TextChoices):
        ACTIVE = "active", "Active"
        ON_LEAVE = "on_leave", "On Leave"
        INACTIVE = "inactive", "Inactive"

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="trainer_profile",
        limit_choices_to={"role": "TRAINER"},
    )
    phone = models.CharField(max_length=40, blank=True, default="")
    specialization = models.CharField(max_length=120, blank=True, default="")
    specializations = models.JSONField(default=list, blank=True)
    bio = models.TextField(blank=True, default="")
    availability = models.CharField(max_length=160, blank=True, default="")
    available_days = models.JSONField(default=list, blank=True)
    available_start = models.CharField(max_length=5, blank=True, default="")
    available_end = models.CharField(max_length=5, blank=True, default="")
    offers_one_on_one = models.BooleanField(default=True)
    offers_group = models.BooleanField(default=True)
    max_members = models.PositiveSmallIntegerField(default=20)
    session_capacity = models.PositiveSmallIntegerField(default=20)
    offered_services = models.ManyToManyField(
        "finance.ServiceRate",
        blank=True,
        related_name="trainers",
    )
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.ACTIVE)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["user__first_name", "user__username"]

    def __str__(self):
        return f"TrainerProfile<{self.user_id}>"


class TrainerAssignment(models.Model):
    """Who trains a member, from ``assigned_at`` until ``ended_at``. Null ``ended_at`` means current."""

    member = models.ForeignKey(
        "membership.MemberProfile", on_delete=models.CASCADE, related_name="trainer_assignments"
    )
    trainer = models.ForeignKey(TrainerProfile, on_delete=models.PROTECT, related_name="assignments")
    assigned_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    assigned_at = models.DateTimeField(auto_now_add=True)
    ended_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-assigned_at", "-id"]
        indexes = [models.Index(fields=["member", "ended_at"], name="trainer_assign_member_idx")]


class TrainerRequest(models.Model):
    """A member's request for a trainer. The owner approves or declines it."""

    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending"
        APPROVED = "APPROVED", "Approved"
        DECLINED = "DECLINED", "Declined"
        CANCELLED = "CANCELLED", "Cancelled"

    member = models.ForeignKey("membership.MemberProfile", on_delete=models.CASCADE, related_name="trainer_requests")
    trainer = models.ForeignKey(
        TrainerProfile, null=True, blank=True, on_delete=models.SET_NULL, related_name="requests"
    )
    note = models.TextField(blank=True, default="")
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING)
    decided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    decided_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at", "-id"]


class TrainerSession(models.Model):
    """A coaching class or 1-on-1 session scheduled by a trainer."""

    class SessionType(models.TextChoices):
        ONE_ON_ONE = "one_on_one", "One-on-One"
        GROUP = "group", "Group Training"

    class Status(models.TextChoices):
        SCHEDULED = "scheduled", "Scheduled"
        DELAYED = "delayed", "Delayed"
        COMPLETED = "completed", "Completed"
        CANCELLED = "cancelled", "Cancelled"

    DAY_CHOICES = [
        (0, "Sunday"),
        (1, "Monday"),
        (2, "Tuesday"),
        (3, "Wednesday"),
        (4, "Thursday"),
        (5, "Friday"),
        (6, "Saturday"),
    ]

    trainer = models.ForeignKey(
        TrainerProfile,
        on_delete=models.CASCADE,
        related_name="sessions",
    )
    name = models.CharField(max_length=120)
    session_type = models.CharField(
        max_length=20,
        choices=SessionType.choices,
        default=SessionType.GROUP,
    )
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.SCHEDULED,
    )
    day_of_week = models.PositiveSmallIntegerField(choices=DAY_CHOICES)
    session_date = models.DateField(null=True, blank=True)
    start_time = models.CharField(max_length=5)
    duration_mins = models.PositiveSmallIntegerField(default=45)
    capacity = models.PositiveSmallIntegerField(default=12)
    room = models.CharField(max_length=80, blank=True, default="Main Floor")
    notes = models.CharField(max_length=300, blank=True, default="")
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["day_of_week", "start_time", "id"]
        indexes = [
            models.Index(fields=["trainer", "day_of_week"], name="trainer_sess_dow_idx"),
        ]

    def __str__(self):
        return f"TrainerSession<{self.pk}:{self.name}>"


class SessionBooking(models.Model):
    """A member's booking for a TrainerSession on a concrete date."""

    class Status(models.TextChoices):
        BOOKED = "booked", "Booked"
        CANCELLED = "cancelled", "Cancelled"

    session = models.ForeignKey(
        TrainerSession,
        on_delete=models.CASCADE,
        related_name="bookings",
    )
    member = models.ForeignKey(
        "membership.MemberProfile",
        on_delete=models.CASCADE,
        related_name="session_bookings",
    )
    booking_date = models.DateField()
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.BOOKED)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["booking_date", "-created_at"]
        indexes = [
            models.Index(fields=["session", "booking_date", "status"], name="sess_book_slot_idx"),
            models.Index(fields=["member", "booking_date", "status"], name="sess_book_mem_idx"),
        ]

    def __str__(self):
        return f"SessionBooking<{self.pk}:{self.session_id}:{self.member_id}:{self.booking_date}>"


class TrainerFeedback(models.Model):
    """Two-way coaching feedback between a Member and their assigned Trainer."""

    class Direction(models.TextChoices):
        MEMBER_TO_TRAINER = "member_to_trainer", "Member to Trainer"
        TRAINER_TO_MEMBER = "trainer_to_member", "Trainer to Member"

    trainer = models.ForeignKey(
        TrainerProfile,
        on_delete=models.CASCADE,
        related_name="feedback_entries",
    )
    member = models.ForeignKey(
        "membership.MemberProfile",
        on_delete=models.CASCADE,
        related_name="trainer_feedback_entries",
    )
    author = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="authored_trainer_feedback",
    )
    direction = models.CharField(max_length=24, choices=Direction.choices)
    rating = models.PositiveSmallIntegerField(null=True, blank=True)
    comment = models.TextField(max_length=1000)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["trainer", "direction", "-created_at"], name="tr_fb_trainer_idx"),
            models.Index(fields=["member", "direction", "-created_at"], name="tr_fb_member_idx"),
        ]

    def __str__(self):
        return f"TrainerFeedback<{self.pk}:{self.direction}:{self.trainer_id}:{self.member_id}>"


class Specialization(models.Model):
    """Owner-managed trainer specialization list (archived via is_active=False)."""

    name = models.CharField(max_length=60, unique=True)
    is_active = models.BooleanField(default=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name", "id"]

    def __str__(self):
        return f"Specialization<{self.name}>"
