from django.contrib import admin

from .models import Bid, Category, Contract, Job, ProposalVersion, ProposedMilestone, NegotiationRequest

admin.site.register(Category)


@admin.register(Job, Bid, Contract, ProposalVersion, ProposedMilestone, NegotiationRequest)
class MarketplaceAdmin(admin.ModelAdmin):
    """Use the marketplace services for all writes to lifecycle records."""

    actions = None

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False
