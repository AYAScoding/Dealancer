from uuid import uuid4

from django.core import mail
from django.test import TestCase, override_settings
from django.utils.http import urlsafe_base64_encode
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from .models import CustomUser
from .utils import email_verification_token


@override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
class AccountResourceTests(TestCase):
    def setUp(self):
        self.api = APIClient()
        self.user = CustomUser.objects.create_user(email="member@example.invalid", role="CLIENT", is_verified=True)

    def test_logout_revokes_only_own_refresh(self):
        other = CustomUser.objects.create_user(email="other@example.invalid", role="CLIENT")
        refresh = str(RefreshToken.for_user(other))
        self.api.force_authenticate(self.user)
        for payload in ({}, {"refresh": refresh}):
            self.assertEqual(self.api.post("/api/auth/logout/", payload).status_code, 400)
        self.api.force_authenticate(other)
        self.assertEqual(self.api.post("/api/auth/logout/", {"refresh": refresh}).status_code, 200)
        self.assertEqual(self.api.post("/api/auth/token/refresh/", {"refresh": refresh}).status_code, 401)

    def test_registration_returns_same_result_and_preserves_existing_account(self):
        terms = {"email": "new@example.invalid", "first_name": "Test", "last_name": "Account",
                 "role": "CLIENT", "password": "Synthetic-test-834", "confirm_password": "Synthetic-test-834"}
        new = self.api.post("/api/auth/register/", terms)
        duplicate = self.api.post("/api/auth/register/", {**terms, "role": "FREELANCER"})
        self.assertEqual((duplicate.status_code, duplicate.json()), (201, new.json()))
        self.assertEqual(new.status_code, 201)
        self.assertEqual(len(mail.outbox), 1)
        self.assertEqual(CustomUser.objects.get(email=terms["email"]).role, "CLIENT")

    def test_invalid_links_do_not_disclose_account_or_verification_state(self):
        self.user.is_verified = False
        self.user.save(update_fields=["is_verified"])
        uid = urlsafe_base64_encode(str(self.user.pk).encode())
        key = email_verification_token.make_token(self.user)
        self.assertEqual(self.api.get(f"/api/auth/verify-email/{uid}/{key}/").status_code, 200)
        comparison = []
        for value in (str(self.user.pk), str(uuid4()), "invalid"):
            encoded = urlsafe_base64_encode(value.encode())
            verify = self.api.get(f"/api/auth/verify-email/{encoded}/invalid/")
            reset = self.api.post("/api/auth/password-reset/confirm/", {
                "uid": encoded, "token": "invalid", "new_password": "Synthetic-test-834",
                "confirm_password": "Synthetic-test-834"})
            self.assertEqual((verify.status_code, reset.status_code), (400, 400))
            comparison.append((verify.json(), reset.json()))
        self.assertEqual(comparison, comparison[:1] * 3)
