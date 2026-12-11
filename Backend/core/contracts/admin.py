from django.contrib import admin

from jobs.admin import MarketplaceAdmin
from .models import (
    CancellationRequest, ContractActivity, ContractMilestone, Submission, SubmissionAttachment, SubmissionReview,
)

admin.site.register(
    [Submission, SubmissionAttachment, SubmissionReview, ContractActivity, CancellationRequest], MarketplaceAdmin
)


@admin.register(ContractMilestone)
class ContractMilestoneAdmin(MarketplaceAdmin):
    list_display = ("public_id", "contract", "position", "status", "deadline")
    list_select_related = ("contract__job",)
