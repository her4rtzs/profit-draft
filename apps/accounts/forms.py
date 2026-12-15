"""Validation-only forms for the member-auth pages (no persistence).

Field-level validation only; the services own business rules and persistence.
"""

from django import forms

from .validators import validate_real_email


class SignupForm(forms.Form):
    """Public member signup: email + password."""

    email = forms.EmailField(max_length=254)
    password = forms.CharField(widget=forms.PasswordInput)

    def clean_email(self):
        return validate_real_email(self.cleaned_data.get("email", ""))


class LoginForm(forms.Form):
    """Member login: email + password."""

    email = forms.EmailField(max_length=254)
    password = forms.CharField(widget=forms.PasswordInput)


class VerifyForm(forms.Form):
    """OTP entry: exactly 6 ASCII digits.

    A non-digit or wrong-length value is treated as a failed attempt (no format
    oracle); ``000000`` is a valid code with no special-casing.
    """

    code = forms.CharField(max_length=6)

    def clean_code(self):
        code = self.cleaned_data["code"].strip()
        if len(code) != 6 or not code.isascii() or not code.isdigit():
            raise forms.ValidationError("Enter the 6-digit code.")
        return code


class AcceptInviteForm(forms.Form):
    """Staff invite acceptance: username + password + confirm (NO email/role field)."""

    username = forms.CharField(
        min_length=3,
        max_length=30,
        error_messages={"required": "Enter a username."},
    )
    password = forms.CharField(widget=forms.PasswordInput)
    confirm_password = forms.CharField(widget=forms.PasswordInput)

    def clean_username(self):
        import re

        value = (self.cleaned_data.get("username") or "").strip().lower()
        if not re.match(r"^[a-z0-9._]{3,30}$", value):
            raise forms.ValidationError(
                "Username must be 3 to 30 characters (letters, numbers, dot, or underscore)."
            )
        return value

    def clean(self):
        cleaned = super().clean()
        password = cleaned.get("password")
        confirm = cleaned.get("confirm_password")
        if password and confirm and password != confirm:
            raise forms.ValidationError("Passwords do not match.")
        return cleaned


class OnboardingConsentForm(forms.Form):
    """Explicit acceptance of Terms of Service and Privacy Policy on first login."""

    accept_terms = forms.BooleanField(
        required=True,
        error_messages={"required": "You must read and agree to the Terms of Service."},
    )
    accept_privacy = forms.BooleanField(
        required=True,
        error_messages={"required": "You must read and agree to the Privacy Policy."},
    )
