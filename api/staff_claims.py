"""Owner/Cashier review of pending GCash claims.

Approval is one transaction: the claim is marked approved and the existing
membership service activates the member and sets the expiry. Nothing here logs
member names, references or proof links.
"""

from datetime import timedelta

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing.models import PaymentClaim
from apps.billing.services import (
    claim_includes_registration_fee,
    has_claim_is_student_column,
    payment_claims_qs,
)
from apps.finance.services import PLAN_PRICE_CENTAVOS, get_plan_prices_centavos
from apps.membership.models import MemberProfile
from apps.membership.services import PLAN_DAYS, enroll_member
from apps.notifications.models import Notification
from apps.notifications.services import notify

from .permissions import CanReviewClaims, IsActiveOwner


def _plan_for_amount(amount_centavos):
    for plan, price in get_plan_prices_centavos().items():
        if price == amount_centavos:
            return plan
    for plan, price in PLAN_PRICE_CENTAVOS.items():
        if price == amount_centavos:
            return plan
    raise ValidationError("This payment has no matching plan price.")


def _locked_claim(pk):
    claim = (
        payment_claims_qs()
        .select_for_update()
        .select_related("member", "member__user")
        .filter(pk=pk)
        .first()
    )
    if claim is None:
        raise NotFound("Payment not found.")
    return claim


def _claim_row(claim):
    user = claim.member.user
    return {
        "id": claim.pk,
        "member_id": claim.member_id,
        "member_name": user.get_full_name() or user.username,
        "plan": claim.plan,
        "includes_registration_fee": claim_includes_registration_fee(claim),
        "is_student": bool(getattr(claim, "is_student", False)) if has_claim_is_student_column() else False,
        "amount_centavos": claim.amount_centavos,
        "reference_number": claim.reference_number,
        "proof_link": claim.proof_link,
        "created_at": claim.created_at.isoformat(),
        "status": claim.status,
        "reject_reason": claim.reject_reason or "",
        "reviewed_at": claim.reviewed_at.isoformat() if claim.reviewed_at else None,
    }


class StaffClaimListView(APIView):
    """GET claims for review (defaults to pending_review; ?status=approved|rejected|all)."""

    permission_classes = [CanReviewClaims]

    def get(self, request):
        raw_status = (request.query_params.get("status") or "").strip().lower()
        qs = payment_claims_qs().select_related("member", "member__user")
        if raw_status in ("", PaymentClaim.Status.PENDING_REVIEW):
            claims = qs.filter(status=PaymentClaim.Status.PENDING_REVIEW).order_by(
                "created_at", "id"
            )
        elif raw_status == PaymentClaim.Status.APPROVED:
            claims = qs.filter(status=PaymentClaim.Status.APPROVED).order_by(
                "-reviewed_at", "-created_at", "-id"
            )
        elif raw_status == PaymentClaim.Status.REJECTED:
            claims = qs.filter(status=PaymentClaim.Status.REJECTED).order_by(
                "-reviewed_at", "-created_at", "-id"
            )
        elif raw_status == PaymentClaim.Status.VOIDED:
            claims = qs.filter(status=PaymentClaim.Status.VOIDED).order_by(
                "-reviewed_at", "-created_at", "-id"
            )
        elif raw_status == "all":
            claims = qs.order_by("-created_at", "-id")[:300]
        else:
            raise ValidationError("Invalid status filter.")
        return Response({"items": [_claim_row(claim) for claim in claims]})


class ClaimApproveView(APIView):
    """POST approve a claim. Repeating it changes nothing."""

    permission_classes = [CanReviewClaims]

    def post(self, request, pk):
        with transaction.atomic():
            claim = _locked_claim(pk)
            if claim.status == PaymentClaim.Status.APPROVED:
                return Response({"status": "approved", "already_approved": True})
            if claim.status != PaymentClaim.Status.PENDING_REVIEW:
                raise ValidationError("Only a pending payment can be confirmed.")

            member = MemberProfile.objects.select_for_update().get(pk=claim.member_id)
            plan = (
                claim.plan
                if claim.plan in PLAN_PRICE_CENTAVOS
                else _plan_for_amount(claim.amount_centavos)
            )
            today = timezone.localdate()
            start = (
                member.expiry_date
                if member.expiry_date and member.expiry_date >= today
                else today
            )
            end = start + timedelta(days=PLAN_DAYS[plan])
            enroll_member(member, start, end, created_by=request.user)

            claim.status = PaymentClaim.Status.APPROVED
            claim.reviewed_by = request.user
            claim.reviewed_at = timezone.now()
            claim.save(update_fields=["status", "reviewed_by", "reviewed_at"])

            notify(
                member.user,
                "GCash payment approved",
                kind=Notification.Kind.MEMBERSHIP,
                body=(
                    f"Your {plan} membership is active until {end:%b %d, %Y}."
                ),
                link="member-home.html",
            )
            expiry = end
        return Response({"status": "approved", "expiry_date": expiry.isoformat()})


class ClaimRejectView(APIView):
    """POST reject a pending claim with a reason. Nothing is enrolled."""

    permission_classes = [CanReviewClaims]

    def post(self, request, pk):
        reason = str(request.data.get("reason") or "").strip()
        if not reason:
            raise ValidationError("A reason is required to reject a payment.")
        if len(reason) > 500:
            raise ValidationError("The reason must be 500 characters or fewer.")

        with transaction.atomic():
            claim = _locked_claim(pk)
            if claim.status != PaymentClaim.Status.PENDING_REVIEW:
                raise ValidationError("Only a pending payment can be rejected.")
            claim.status = PaymentClaim.Status.REJECTED
            claim.reviewed_by = request.user
            claim.reviewed_at = timezone.now()
            claim.reject_reason = reason
            claim.save(
                update_fields=["status", "reviewed_by", "reviewed_at", "reject_reason"]
            )
        notify(
            claim.member.user,
            "GCash payment rejected",
            kind=Notification.Kind.MEMBERSHIP,
            body=f"Your GCash payment was not approved. Reason: {reason}",
            link="member-home.html",
        )
        return Response({"status": "rejected"})


class ClaimVoidView(APIView):
    """POST /api/staff/claims/<pk>/void/ — Owner only. Marks an approved GCash claim voided with a reason."""

    permission_classes = [IsActiveOwner]

    def post(self, request, pk):
        reason = str((request.data or {}).get("reason") or "").strip()
        if not reason:
            raise ValidationError("A reason is required to void a payment.")
        if len(reason) > 300:
            raise ValidationError("The reason must be 300 characters or fewer.")

        with transaction.atomic():
            claim = _locked_claim(pk)
            if claim.status == PaymentClaim.Status.VOIDED:
                raise ValidationError("Payment is already voided.")
            if claim.status != PaymentClaim.Status.APPROVED:
                raise ValidationError("Only approved GCash payments can be voided.")
            claim.status = PaymentClaim.Status.VOIDED
            claim.reject_reason = reason
            claim.reviewed_by = request.user
            claim.reviewed_at = timezone.now()
            claim.save(update_fields=["status", "reject_reason", "reviewed_by", "reviewed_at"])
        return Response(_claim_row(claim))
