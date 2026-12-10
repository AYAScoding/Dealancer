from io import StringIO

from django.contrib import admin
from django.core.management import call_command
from django.db import IntegrityError, connection, transaction
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.urls import reverse

from users.models import Skill, SkillCategory
from .models import Bid, Contract, Job
from .tests import MarketplaceFixtures


class IntegrityTests(MarketplaceFixtures, TestCase):
    def test_duration_api_and_database(self):
        self.api.force_authenticate(self.first)
        for days in (0, -1):
            response = self.api.patch(f"/api/bids/{self.bid.public_id}/", {"estimated_days": days})
            self.assertEqual(response.status_code, 400)
            self.assertIn("estimated_days", response.data)
            with self.assertRaises(IntegrityError), transaction.atomic():
                Bid.objects.filter(pk=self.bid.pk).update(estimated_days=days)
        self.assertEqual(self.api.patch(f"/api/bids/{self.bid.public_id}/", {"estimated_days": 1}).status_code, 200)

    def test_duplicate_ids(self):
        for url, actor in [(f"/api/jobs/{self.job.public_id}/", self.owner), ("/api/auth/me/profile/", self.first)]:
            self.api.force_authenticate(actor)
            for field, pk in [("category_ids", self.category.pk), ("skill_ids", self.skill.pk)]:
                response = self.api.patch(url, {field: [pk, str(pk)]}, format="json")
                self.assertEqual(response.status_code, 400)
                self.assertIn("only once", str(response.data[field]))

    def test_partial_profile_taxonomy_and_completion(self):
        url = "/api/auth/me/profile/"
        self.api.force_authenticate(self.first)
        category = SkillCategory.objects.create(name="Writing")
        skill = Skill.objects.create(name="Copy", category=category)
        categories = [self.category.pk, category.pk]
        skills = [self.skill.pk, skill.pk]
        for data in [{"category_ids": categories}, {"skill_ids": skills}, {"skill_ids": []}]:
            self.assertEqual(self.api.patch(url, data, format="json").status_code, 400)
        self.assertEqual(self.api.patch(url, {"category_ids": categories, "skill_ids": skills}, format="json").status_code, 200)
        profile = self.first.freelancer_profile
        self.assertTrue(self.first.is_profile_complete)
        profile.skills.remove(skill)
        self.assertFalse(self.first.is_profile_complete)
        self.assertEqual(self.api.patch(url, {"category_ids": [self.category.pk]}, format="json").status_code, 200)
        self.assertTrue(self.first.is_profile_complete)
        self.assertEqual(self.api.patch(url, {"category_ids": [], "skill_ids": []}, format="json").status_code, 200)
        self.assertFalse(self.first.is_profile_complete)

    def test_admin_write_routes_and_bulk_actions(self):
        self.hire()
        self.owner.is_staff = self.owner.is_superuser = True
        self.owner.save()
        self.client.force_login(self.owner)
        for obj in [self.job, self.bid, self.bid.current_version, self.bid.milestones.get(), Contract.objects.get()]:
            prefix = "admin:jobs_" + obj._meta.model_name
            change = reverse(prefix + "_change", args=[obj.pk])
            self.assertEqual(self.client.get(change).status_code, 200)
            for route in [change, reverse(prefix + "_add"), reverse(prefix + "_delete", args=[obj.pk])]:
                self.assertEqual(self.client.post(route, {"status": "CANCELLED"}).status_code, 403)
            response = self.client.post(reverse(prefix + "_changelist"), {
                "action": "delete_selected", "_selected_action": obj.pk, "post": "yes"})
            self.assertFalse(response.context["cl"].model_admin.get_actions(response.wsgi_request))
        self.assertEqual(self.client.post(reverse("admin:users_customuser_delete", args=[self.first.pk])).status_code, 403)
        user_admin = admin.site._registry[type(self.first)]
        self.assertIn("role", user_admin.get_readonly_fields(response.wsgi_request, self.first))
        self.assert_hired(self.bid)

    def audit(self):
        output = StringIO()
        with CaptureQueriesContext(connection) as queries:
            call_command("audit_marketplace", stdout=output)
        self.assertEqual(len(queries), 1)
        self.assertRegex(queries[0]["sql"], r"^(?:DECLARE .+? CURSOR .*?FOR )?SELECT ")
        return output.getvalue()

    def test_audit_clean_then_inconsistent_history(self):
        self.hire()
        self.assertIn("Findings: 0", self.audit())
        contract = Contract.objects.get()
        other_job = self.make_job()
        Bid.objects.filter(pk=self.rival.pk).update(status=Bid.Status.ACCEPTED)
        Contract.objects.filter(pk=contract.pk).update(job=other_job, client=self.first, freelancer=self.second, amount=1)
        findings = self.audit()
        for issue in ["multiple accepted bids", "missing contract", "belongs to another job",
                      "client mismatch", "freelancer mismatch", "amount mismatch", "statuses disagree"]:
            self.assertIn(issue, findings)
        Bid.objects.filter(pk=self.bid.pk).update(status=Bid.Status.REJECTED)
        self.assertIn("linked bid is not accepted", self.audit())
