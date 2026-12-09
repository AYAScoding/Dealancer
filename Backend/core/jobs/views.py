# jobs/views.py
from rest_framework import viewsets, permissions
from rest_framework.decorators import action
from rest_framework.response import Response
from django.db.models import Count
from django.db import transaction
from django.shortcuts import get_object_or_404
from django_filters.rest_framework import DjangoFilterBackend
from rest_framework.filters import SearchFilter, OrderingFilter

from .models import Job, Bid, Contract
from users.models import SkillCategory
from .serializers import JobListSerializer, JobDetailSerializer, BidSerializer, CategorySerializer, ContractSerializer
from .permissions import IsClientOrReadOnly, IsJobOwner, IsFreelancerBidOwner
from .filters import JobFilter
from users.permissions import IsProfileComplete, IsFreelancer
from .services import MarketplaceConflict, accept_bid, lock_job, transition_job


class CategoryViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = SkillCategory.objects.all()
    serializer_class = CategorySerializer
    permission_classes = [permissions.IsAuthenticated]


class JobViewSet(viewsets.ModelViewSet):
    permission_classes = [IsProfileComplete, IsClientOrReadOnly, IsJobOwner]

    filter_backends = [DjangoFilterBackend, SearchFilter, OrderingFilter]
    filterset_class = JobFilter
    search_fields = ["title", "description"]         # ?search=
    ordering_fields = ["created_at", "budget_max"]   # ?ordering=

    def get_queryset(self):
        # Annotate bid_count once here — used by list serializer
        return Job.objects.select_related("client") \
                          .prefetch_related("categories", "skills_required") \
                          .annotate(bid_count=Count("bids"))

    def get_serializer_class(self):
        # Use lightweight serializer for lists, full serializer for detail/write
        if self.action == "list" or self.action == "my_jobs":
            return JobListSerializer
        return JobDetailSerializer

    @action(detail=False, methods=["get"], permission_classes=[permissions.IsAuthenticated])
    def my_jobs(self, request):
        """Return jobs posted by the authenticated client."""
        queryset = Job.objects.filter(client=request.user).select_related("client")\
            .prefetch_related("categories", "skills_required")\
            .annotate(bid_count=Count("bids"))
        page = self.paginate_queryset(queryset)
        if page is not None:
            serializer = JobListSerializer(page, many=True, context={"request": request})
            return self.get_paginated_response(serializer.data)
        serializer = JobListSerializer(queryset, many=True, context={"request": request})
        return Response(serializer.data)

    def get_object(self):
        obj = super().get_object()
        if self.action in ("update", "partial_update", "destroy"):
            obj = lock_job(obj.pk)
            self.check_object_permissions(self.request, obj)
        return obj

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        return super().update(request, *args, **kwargs)

    @transaction.atomic
    def destroy(self, request, *args, **kwargs):
        return super().destroy(request, *args, **kwargs)

    def perform_destroy(self, job):
        if job.bids.exists() or Contract.objects.filter(job=job).exists():
            raise MarketplaceConflict("Jobs with proposals or contracts must retain their history.")
        job.delete()

    @action(detail=True, methods=["patch"])
    def update_status(self, request, pk=None):
        job, _ = transition_job(request.user, self.get_object().pk, request.data.get("status"))
        return Response(self.get_serializer(job).data)


class BidViewSet(viewsets.ModelViewSet):
    serializer_class = BidSerializer
    http_method_names = ["get", "post", "patch", "delete"]  # No PUT — partial updates only

    def get_permissions(self):
        if self.action == "create":
            # Only freelancers can create bids
            return [permissions.IsAuthenticated(), IsProfileComplete(), IsFreelancer()]
        if self.action == "accept":
            return [permissions.IsAuthenticated(), IsProfileComplete()]
        return [permissions.IsAuthenticated(), IsFreelancerBidOwner(), IsProfileComplete()]


    def get_queryset(self):
        user = self.request.user
        queryset = Bid.objects.select_related("job", "freelancer", "current_version").prefetch_related(
            "current_version__milestones"
        )
        if getattr(user, "role", None) == "CLIENT":
            return queryset.filter(job__client=user)
        return queryset.filter(freelancer=user)

    @transaction.atomic
    def perform_create(self, serializer):
        job = lock_job(serializer.validated_data["job"].pk)
        if job.status != Job.Status.OPEN or job.bids.filter(freelancer=self.request.user).exists():
            raise MarketplaceConflict("This job cannot accept this proposal.")
        serializer.save(job=job)

    def get_object(self):
        bid = super().get_object()
        if self.action in ("partial_update", "destroy", "withdraw"):
            job = lock_job(bid.job_id)
            bid = get_object_or_404(Bid, pk=bid.pk, job=job)
            self.check_object_permissions(self.request, bid)
            if self.action == "partial_update" and "proposal_version_id" in self.request.data:
                if str(self.request.data["proposal_version_id"]) != str(bid.current_version_id):
                    raise MarketplaceConflict("The proposal has changed. Review the current version.")
            if bid.status != Bid.Status.PENDING:
                raise MarketplaceConflict("Only pending bids can be changed.")
        return bid

    @transaction.atomic
    def partial_update(self, request, *args, **kwargs):
        return super().partial_update(request, *args, **kwargs)

    @transaction.atomic
    def destroy(self, request, *args, **kwargs):
        self.get_object()
        raise MarketplaceConflict("Published proposals must be withdrawn to preserve history.")

    @action(detail=True, methods=["patch"])
    @transaction.atomic
    def withdraw(self, request, pk=None):
        bid = self.get_object()
        bid.status = Bid.Status.WITHDRAWN
        bid.save(update_fields=["status", "updated_at"])
        return Response(self.get_serializer(bid).data)

    @action(detail=True, methods=["post"])
    def accept(self, request, pk=None):
        bid = self.get_object()
        accepted = accept_bid(request.user, bid.job_id, bid.pk, request.data.get("proposal_version_id"))
        return Response(self.get_serializer(accepted).data)


class ContractViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = ContractSerializer
    permission_classes = [permissions.IsAuthenticated, IsProfileComplete]

    def get_queryset(self):
        user = self.request.user
        queryset = Contract.objects.select_related("client", "freelancer", "job", "accepted_bid", "hired_version").prefetch_related("hired_version__milestones")
        if getattr(user, "role", None) == "CLIENT":
            return queryset.filter(client=user)
        return queryset.filter(freelancer=user)

    def _transition(self, request, new_status):
        contract = self.get_object()
        _, updated = transition_job(request.user, contract.job_id, new_status, contract_id=contract.pk)
        return Response(self.get_serializer(updated).data)

    @action(detail=True, methods=["patch"])
    def complete(self, request, pk=None):
        return self._transition(request, Contract.Status.COMPLETED)

    @action(detail=True, methods=["patch"])
    def cancel(self, request, pk=None):
        return self._transition(request, Contract.Status.CANCELLED)
