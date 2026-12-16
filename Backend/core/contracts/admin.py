from django.contrib import admin

from jobs.admin import MarketplaceAdmin
from .disputes import is_moderator
from .models import (
    CancellationRequest, ContractActivity, ContractMilestone, Dispute, DisputeAttachment, DisputeStatement,
    Submission, SubmissionAttachment, SubmissionReview,
)

admin.site.register(
    [Submission, SubmissionAttachment, SubmissionReview, CancellationRequest], MarketplaceAdmin
)


@admin.register(ContractMilestone)
class ContractMilestoneAdmin(MarketplaceAdmin):
    list_display = ("public_id", "contract", "position", "status", "deadline")
    list_select_related = ("contract__job",)


@admin.register(Dispute, DisputeStatement, DisputeAttachment)
class DisputeAdmin(MarketplaceAdmin):
    def has_view_permission(self, request, obj=None):
        return is_moderator(request.user)


@admin.register(ContractActivity)
class ActivityAdmin(MarketplaceAdmin):
    def get_queryset(self, request):
        rows = super().get_queryset(request)
        return rows if is_moderator(request.user) else rows.filter(dispute__isnull=True)
