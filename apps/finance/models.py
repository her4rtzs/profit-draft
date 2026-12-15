"""Finance domain models (Module 3) — stubs for the first build.

Only a read-model stub ships this pass; reporting aggregation is deferred.
Amounts are ALWAYS integer centavos, never floats (per AGENTS.md).
"""

from django.conf import settings
from django.db import models
from django.db.models import Q


class TransactionRecord(models.Model):
    """Read-model stub linking a payment into the finance ledger."""

    payment = models.ForeignKey(
        "billing.Payment",
        on_delete=models.CASCADE,
        related_name="transaction_records",
    )
    amount_centavos = models.PositiveIntegerField()
    recorded_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"TransactionRecord<{self.pk} payment={self.payment_id}>"


class ManualPayment(models.Model):
    """A payment staff recorded at the desk: cash or GCash.

    Kept separate from ``billing.Payment`` on purpose: that table holds
    read-only history from the retired online gateway, while a desk payment is
    settled the moment staff record it.
    """

    class Plan(models.TextChoices):
        DAILY = "daily", "Daily"
        MONTHLY = "monthly", "Monthly"
        QUARTERLY = "quarterly", "Quarterly"
        ANNUAL = "annual", "Annual"
        REGISTRATION_FEE = "registration_fee", "Registration Fee"
        COACHING_SESSION = "coaching_session", "Coaching (Per Session)"
        COACHING_MONTHLY = "coaching_monthly", "Coaching (Monthly)"
        BOXING_SESSION = "boxing_session", "Boxing & Muay Thai (Per Session)"
        BOXING_10 = "boxing_10", "Boxing & Muay Thai (10 Sessions)"
        TREADMILL_MONTHLY = "treadmill_monthly", "Monthly Treadmill"

    class Method(models.TextChoices):
        CASH = "CASH", "Cash"
        GCASH = "GCASH", "GCash"

    class Status(models.TextChoices):
        PAID = "paid", "Paid"
        VOIDED = "voided", "Voided"

    member = models.ForeignKey(
        "membership.MemberProfile",
        on_delete=models.PROTECT,
        related_name="manual_payments",
    )
    plan = models.CharField(max_length=20, choices=Plan.choices)
    method = models.CharField(max_length=20, choices=Method.choices)
    amount_centavos = models.PositiveIntegerField()
    # Required for GCash desk payments. Stored with spaces removed so it
    # matches the reference on a member's GCash claim.
    reference_number = models.CharField(max_length=64, null=True, blank=True)
    paid_on = models.DateField()
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.PAID,
    )
    void_reason = models.CharField(max_length=300, blank=True, default="")
    voided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )
    voided_at = models.DateTimeField(null=True, blank=True)
    recorded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["reference_number"],
                condition=Q(method="GCASH", status="paid") & ~Q(reference_number=""),
                name="unique_desk_gcash_reference",
            ),
        ]

    def __str__(self):
        return f"ManualPayment<{self.pk} {self.plan} {self.method}>"

    def save(self, *args, **kwargs):
        if self.reference_number is not None:
            self.reference_number = self.reference_number.replace(" ", "")
        super().save(*args, **kwargs)


class PlanPrice(models.Model):
    """Owner-configurable membership plan price (stored in integer centavos)."""

    plan = models.CharField(max_length=20, unique=True)
    price_centavos = models.PositiveIntegerField()
    student_price_centavos = models.PositiveIntegerField(null=True, blank=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"PlanPrice<{self.plan}={self.price_centavos}>"


class GcashQrSetting(models.Model):
    """Owner-configurable GCash QR image stored as a base64 data URL (serverless-safe)."""

    image_data = models.TextField(blank=True, default="")
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"GcashQrSetting<custom={bool(self.image_data)}>"


class ServiceRate(models.Model):
    """Owner-managed custom coaching rate or gym add-on (archived via is_active=False)."""

    name = models.CharField(max_length=80)
    category = models.CharField(max_length=40, blank=True, default="Coaching")
    description = models.CharField(max_length=160, blank=True, default="")
    price_centavos = models.PositiveIntegerField()
    student_price_centavos = models.PositiveIntegerField(null=True, blank=True)
    is_active = models.BooleanField(default=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["category", "name", "id"]

    def __str__(self):
        return f"ServiceRate<{self.name}={self.price_centavos}>"



