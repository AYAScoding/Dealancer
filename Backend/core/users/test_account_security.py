import base64
from datetime import datetime, timedelta
from io import BytesIO
from tempfile import TemporaryDirectory
from unittest.mock import patch

import pyotp
import qrcode
from PIL import Image
from django.core import signing
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from rest_framework.test import APITestCase

from .models import CustomUser
from .views import TWO_FA_TOKEN_SALT, two_factor_version


class AccountSecurityTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.user = CustomUser.objects.create_user(email='security@example.com', password='Testing-Password-123!', first_name='Test', last_name='User', role='CLIENT', is_verified=True)
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        setting = override_settings(MEDIA_ROOT=self.temp.name)
        setting.enable()
        self.addCleanup(setting.disable)

    def post(self, action, data=None):
        return self.client.post(f'/api/auth/2fa/{action}/', data or {}, format='json')

    def login(self):
        return self.client.post('/api/auth/login/', {'email':self.user.email, 'password':'Testing-Password-123!'}, format='json')

    def enable(self):
        self.user.totp_secret = pyotp.random_base32()
        self.user.is_2fa_enabled = True
        self.user.save()

    def test_enrollment_login_single_use_and_disable(self):
        self.client.force_authenticate(self.user)
        setup = self.post('setup')
        self.assertEqual(setup.status_code, 200)
        self.assertTrue(base64.b64decode(setup.data['qr_code']).startswith(b'\x89PNG'))
        self.user.refresh_from_db()
        self.assertFalse(self.user.is_2fa_enabled)
        code = pyotp.TOTP(setup.data['secret']).now()
        self.assertEqual(self.post('verify-setup', {'otp_code':code}).status_code, 200)
        self.user.refresh_from_db()
        self.assertEqual(self.client.get('/api/auth/2fa/status/').data, {'is_2fa_enabled':True})
        self.assertEqual(self.post('setup').status_code, 400)
        self.assertNotIn('totp_secret', self.client.get('/api/auth/me/').data)
        self.client.force_authenticate(None)
        cache.clear()
        login = self.login()
        self.assertNotIn('tokens', login.data)
        token = login.data['ephemeral_token']
        confirmed = self.post('confirm', {'ephemeral_token':token,'otp_code':code})
        self.assertIn('tokens', confirmed.data)
        self.assertNotIn('totp_secret', confirmed.data['user'])
        self.assertEqual(self.post('confirm', {'ephemeral_token':token,'otp_code':code}).data['code'], 'session_expired')
        self.user.refresh_from_db()
        self.client.force_authenticate(self.user)
        self.assertEqual(self.post('disable', {'otp_code':'abc'}).status_code, 400)
        self.assertEqual(self.post('disable', {'otp_code':code}).status_code, 200)
        self.user.refresh_from_db()
        self.assertIsNone(self.user.totp_secret)
        self.client.force_authenticate(None)
        self.assertIn('tokens', self.login().data)

    def test_invalid_expired_and_changed_sessions(self):
        self.enable()
        for token in (None, [], 'invalid'):
            self.assertEqual(self.post('confirm', {'ephemeral_token':token,'otp_code':'123456'}).status_code, 400)
        with patch('django.core.signing.time.time', return_value=1):
            expired = signing.dumps({'user_id':str(self.user.id)}, salt=TWO_FA_TOKEN_SALT)
        self.assertEqual(self.post('confirm', {'ephemeral_token':expired,'otp_code':'123456'}).data['code'], 'session_expired')
        token = self.login().data['ephemeral_token']
        self.user.set_password('New-password-123!')
        self.user.save()
        self.assertEqual(self.post('confirm', {'ephemeral_token':token,'otp_code':pyotp.TOTP(self.user.totp_secret).now()}).status_code, 400)

    def test_restarting_setup_preserves_scanned_key(self):
        self.client.force_authenticate(self.user)
        with patch('users.views.qrcode.make', wraps=qrcode.make) as make_qr:
            first = self.post('setup')
        authenticator = pyotp.parse_uri(make_qr.call_args.args[0])
        second = self.post('setup')
        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.data['secret'], first.data['secret'])
        self.assertEqual(authenticator.secret, first.data['secret'])
        self.assertEqual(self.post('verify-setup', {'otp_code':authenticator.now()}).status_code, 200)
        # A stale authenticated user instance must not expose an enabled key.
        self.assertEqual(self.post('setup').status_code, 400)
        self.user.refresh_from_db()
        self.assertTrue(self.user.is_2fa_enabled)

    def test_totp_allows_boundary_delay_but_not_large_clock_skew(self):
        self.client.force_authenticate(self.user)
        secret = self.post('setup').data['secret']
        totp = pyotp.TOTP(secret)
        now = datetime.now()
        self.assertEqual(self.post('verify-setup', {'otp_code':totp.at(now - timedelta(minutes=5))}).status_code, 400)
        self.assertEqual(self.post('verify-setup', {'otp_code':totp.at(now - timedelta(seconds=30))}).status_code, 200)

    def test_explicit_restart_invalidates_old_wizard_and_identifies_new_entry(self):
        self.client.force_authenticate(self.user)
        old = self.post('setup').data
        new = self.post('setup', {'restart': True}).data
        self.assertNotEqual(old['secret'], new['secret'])
        self.assertIn(new['setup_id'][:6], new['account_name'])
        code = pyotp.TOTP(new['secret']).now()
        stale = self.post('verify-setup', {'otp_code': code, 'setup_id': old['setup_id']})
        self.assertEqual(stale.status_code, 409)
        self.assertEqual(stale.data['code'], 'setup_changed')
        self.assertEqual(self.post('verify-setup', {'otp_code': code, 'setup_id': new['setup_id']}).status_code, 200)
        self.assertEqual(self.post('setup', {'restart': True}).status_code, 400)

    def test_verification_uses_utc_not_naive_local_time(self):
        from datetime import timezone
        from .views import verify_totp
        self.enable()
        instant = datetime(2026, 11, 1, 17, 0, tzinfo=timezone.utc)
        code = pyotp.TOTP(self.user.totp_secret).at(instant)
        with patch('users.views.timezone.now', return_value=instant):
            self.assertTrue(verify_totp(self.user, code))

    def test_five_failed_codes_expire_challenge(self):
        self.enable()
        token = self.login().data['ephemeral_token']
        for _ in range(5):
            self.assertEqual(self.post('confirm', {'ephemeral_token':token,'otp_code':'invalid'}).status_code, 400)
        self.assertEqual(self.post('confirm', {'ephemeral_token':token,'otp_code':pyotp.TOTP(self.user.totp_secret).now()}).data['code'], 'session_expired')

    def test_inactive_user_cannot_login(self):
        self.user.is_active = False
        self.user.save()
        self.assertEqual(self.login().status_code, 401)

    def test_malformed_signed_uuid_and_otp_are_rejected(self):
        self.enable()
        token = signing.dumps({'user_id':'bad-uuid','nonce':'abc','version':two_factor_version(self.user)}, salt=TWO_FA_TOKEN_SALT)
        self.assertEqual(self.post('confirm', {'ephemeral_token':token,'otp_code':{}}).status_code, 400)
        self.client.force_authenticate(self.user)
        self.assertEqual(self.post('disable', {'otp_code':['123456']}).status_code, 400)

    def test_anonymous_setup_is_denied(self):
        self.assertEqual(self.post('setup').status_code, 401)

    def test_confirmation_is_rate_limited(self):
        for _ in range(10):
            self.post('confirm', {'ephemeral_token':'bad','otp_code':'123456'})
        self.assertEqual(self.post('confirm', {'ephemeral_token':'bad','otp_code':'123456'}).status_code, 429)

    def test_freelancer_can_upload_photo_before_completing_profile(self):
        freelancer = CustomUser.objects.create_user(email='freelancer@example.com', role='FREELANCER', password='Test-123!')
        self.client.force_authenticate(freelancer)
        output = BytesIO()
        Image.new('RGB', (100, 100)).save(output, 'JPEG')
        response = self.client.patch('/api/auth/me/profile/', {'photo':SimpleUploadedFile('photo.jpg', output.getvalue(), content_type='image/jpeg')}, format='multipart')
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data['photo'])

    def test_photo_saved_rewritten_replaced_and_invalid_files_rejected(self):
        self.client.force_authenticate(self.user)
        output = BytesIO()
        Image.new('RGB', (800, 600), 'red').save(output, 'PNG')
        def upload(name='portrait.png', content=None):
            return self.client.patch('/api/auth/me/profile/', {'photo':SimpleUploadedFile(name, output.getvalue() if content is None else content, content_type='image/png')}, format='multipart')
        first = upload()
        self.assertEqual(first.status_code, 200, first.data)
        profile = self.user.client_profile
        profile.refresh_from_db()
        old_name = profile.photo.name
        with profile.photo.open('rb') as saved:
            with Image.open(saved) as image:
                self.assertEqual(image.format, 'JPEG')
                self.assertLessEqual(max(image.size), 512)
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(upload().status_code, 200)
        self.assertFalse(profile.photo.storage.exists(old_name))
        for name, content in [('bad.jpg',b'<script>alert(1)</script>'),('bad.php',None),('large.png',b'x'*(2*1024*1024+1))]:
            self.assertEqual(upload(name,content).status_code, 400)

    def test_photo_upload_does_not_update_another_user(self):
        other = CustomUser.objects.create_user(email='other@example.com',role='FREELANCER',password='Test-123!')
        self.client.force_authenticate(self.user)
        self.client.patch('/api/auth/me/profile/', {'user':str(other.id),'company_name':'Mine'}, format='json')
        other.freelancer_profile.refresh_from_db()
        self.assertFalse(other.freelancer_profile.photo)
