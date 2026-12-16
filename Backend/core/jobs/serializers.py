# jobs/serializers.py
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers
from .models import Job, Bid, Contract, ProposalVersion, NegotiationRequest
from .proposals import publish_terms
from users.models import SkillCategory, Skill
from users.serializers import SkillCategorySerializer, SkillSerializer, validate_unique_ids


class CategorySerializer(serializers.ModelSerializer):
    class Meta:
        model = SkillCategory
        fields = ["id", "name"]


class PublicUUIDField(serializers.UUIDField):
    def to_internal_value(self, data):
        value = super().to_internal_value(data)
        if not isinstance(data, str) or value.version != 4:
            self.fail("invalid", value=data)
        return value


class OpenJobField(PublicUUIDField):
    def to_internal_value(self, data):
        public_id = super().to_internal_value(data)
        try:
            return Job.objects.get(public_id=public_id, status=Job.Status.OPEN)
        except Job.DoesNotExist:
            raise serializers.ValidationError("Select an available open job.")

    def to_representation(self, value):
        return str(value.public_id)


class MilestoneSerializer(serializers.Serializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    position = serializers.IntegerField(read_only=True)
    scope = serializers.CharField()
    due_day = serializers.IntegerField(min_value=1, max_value=2147483647)
    amount = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=0, required=False, allow_null=True)


class BidSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    job = OpenJobField()
    milestones = MilestoneSerializer(many=True, required=False, allow_empty=False)
    proposal_version_id = serializers.UUIDField(source="current_version.public_id", read_only=True)
    freelancer = serializers.StringRelatedField(read_only=True)
    freelancer_id = serializers.PrimaryKeyRelatedField(source="freelancer", read_only=True)
    job_title = serializers.CharField(source="job.title", read_only=True)
    job_status = serializers.CharField(source="job.status", read_only=True)

    class Meta:
        model = Bid
        fields = [
            "id", "proposal_version_id", "milestones", "job", "job_title", "job_status", "freelancer", "freelancer_id", "cover_letter",
            "proposed_amount", "estimated_days", "status", "created_at",
        ]
        read_only_fields = ["freelancer", "freelancer_id", "job_title", "job_status", "status", "created_at"]

    def validate(self, data):
        request = self.context["request"]
        job = data.get("job") or getattr(self.instance, "job", None)

        if self.instance and job.pk != self.instance.job_id:
            raise serializers.ValidationError({"job": "A proposal cannot move to another job."})

        # Rule: Can only bid on OPEN jobs
        if job.status != Job.Status.OPEN:
            raise serializers.ValidationError("You can only bid on open jobs.")

        # Rule: Client cannot bid on their own job
        if job.client == request.user:
            raise serializers.ValidationError("You cannot bid on your own job.")

        # Rule: One bid per freelancer (belt + suspenders over DB constraint)
        existing_bid = Bid.objects.filter(job=job, freelancer=request.user)
        if self.instance:
            existing_bid = existing_bid.exclude(pk=self.instance.pk)
        if existing_bid.exists():
            raise serializers.ValidationError("You have already submitted a bid for this job.")

        return data

    def create(self, validated_data):
        milestones = validated_data.pop("milestones", None)
        bid = Bid.objects.create(freelancer=self.context["request"].user, **validated_data)
        return publish_terms(bid, validated_data, milestones)

    def update(self, instance, validated_data):
        validated_data.pop("job", None)
        if not validated_data:
            return instance
        milestones = validated_data.pop("milestones", None)
        return publish_terms(instance, validated_data, milestones)

    def to_representation(self, instance):
        data = super().to_representation(instance)
        version = instance.current_version
        for key in ("cover_letter", "estimated_days", "proposed_amount"):
            data[key] = self.fields[key].to_representation(getattr(version, key))
        return data


class BidRevisionSerializer(BidSerializer):
    proposal_version_id = PublicUUIDField(
        source="current_version.public_id", required=False,
        help_text="Version being revised. Required after negotiation begins.",
    )


class JobListSerializer(serializers.ModelSerializer):
    """Lightweight serializer for list views — avoids N+1 on bids."""
    id = serializers.UUIDField(source="public_id", read_only=True)
    categories = SkillCategorySerializer(many=True, read_only=True)
    bid_count = serializers.IntegerField(read_only=True)  # annotated in viewset
    client_id = serializers.PrimaryKeyRelatedField(source='client', read_only=True)

    class Meta:
        model = Job
        fields = [
            "id", "title", "categories", "budget_type",
            "budget_min", "budget_max", "status", "deadline",
            "created_at", "bid_count", "client_id",
        ]


class JobDetailSerializer(serializers.ModelSerializer):
    """Full serializer for retrieve — includes bids (clients see all, freelancers see own)."""
    id = serializers.UUIDField(source="public_id", read_only=True)
    categories = SkillCategorySerializer(many=True, read_only=True)
    category_ids = serializers.PrimaryKeyRelatedField(
        queryset=SkillCategory.objects.all(),
        many=True,
        write_only=True,
        required=True,
        source="categories"
    )
    skills_required = SkillSerializer(many=True, read_only=True)
    skill_ids = serializers.PrimaryKeyRelatedField(
        queryset=Skill.objects.all(),
        many=True,
        write_only=True,
        required=False,
        source="skills_required"
    )
    bids = serializers.SerializerMethodField()
    client = serializers.StringRelatedField(read_only=True)
    client_id = serializers.PrimaryKeyRelatedField(source='client', read_only=True)

    validate_category_ids = staticmethod(validate_unique_ids)
    validate_skill_ids = staticmethod(validate_unique_ids)

    class Meta:
        model = Job
        fields = [
            "id", "title", "description", "client", "client_id", "categories", "category_ids",
            "skills_required", "skill_ids", "budget_type", "budget_min", "budget_max",
            "deadline", "status", "bids", "created_at", "updated_at",
        ]
        read_only_fields = ["client", "status", "created_at", "updated_at"]

    @extend_schema_field(BidSerializer(many=True))
    def get_bids(self, obj):
        request = self.context["request"]
        user = request.user
        # Clients see all bids on their job; freelancers see only their own bid
        if obj.client == user:
            bids = obj.bids.all()
        else:
            bids = obj.bids.filter(freelancer=user)
        bids = bids.select_related("current_version", "freelancer", "job").prefetch_related("current_version__milestones")
        return BidSerializer(bids, many=True, context=self.context).data

    def validate(self, data):
        if (self.instance and "budget_type" in data and data["budget_type"] != self.instance.budget_type
                and self.instance.bids.exists()):
            raise serializers.ValidationError({"budget_type": "Existing proposals use the current budget type."})
        # 1. Budget validation
        budget_min = data.get("budget_min", getattr(self.instance, "budget_min", None))
        budget_max = data.get("budget_max", getattr(self.instance, "budget_max", None))
        if budget_min is not None and budget_max is not None and budget_min > budget_max:
            raise serializers.ValidationError({"budget_min": "budget_min cannot exceed budget_max."})

        # Retrieve categories and skills from input (or fallback to instance)
        categories = data.get("categories")
        if categories is None and self.instance:
            categories = list(self.instance.categories.all())
        elif categories is None:
            categories = []

        skills_required = data.get("skills_required")
        if skills_required is None and self.instance:
            skills_required = list(self.instance.skills_required.all())
        elif skills_required is None:
            skills_required = []

        # 2. Category limit check: at least 1, max 2 categories
        if len(categories) < 1:
            raise serializers.ValidationError({"category_ids": "You must select at least one job category."})
        if len(categories) > 2:
            raise serializers.ValidationError({"category_ids": "You can select a maximum of 2 job categories."})

        # 3. Skills category check: all skills must belong to the chosen categories
        category_ids_set = {c.id for c in categories}
        skills_by_category = {}
        for skill in skills_required:
            if not skill.category or skill.category.id not in category_ids_set:
                raise serializers.ValidationError({
                    "skill_ids": f"Skill '{skill.name}' does not belong to any of the chosen job categories."
                })
            skills_by_category.setdefault(skill.category.id, []).append(skill)

        # 4. Limit check: Max 5 skills per chosen category
        for cat_id, skills_in_cat in skills_by_category.items():
            if len(skills_in_cat) > 5:
                cat_name = SkillCategory.objects.get(id=cat_id).name
                raise serializers.ValidationError({
                    "skill_ids": f"You can select a maximum of 5 skills for the '{cat_name}' category."
                })

        return data

    def create(self, validated_data):
        categories = validated_data.pop("categories", [])
        skills_required = validated_data.pop("skills_required", [])
        validated_data["client"] = self.context["request"].user

        job = Job.objects.create(**validated_data)
        job.categories.set(categories)
        job.skills_required.set(skills_required)
        return job

    def update(self, instance, validated_data):
        categories = validated_data.pop("categories", None)
        skills_required = validated_data.pop("skills_required", None)

        for attr, value in validated_data.items():
            setattr(instance, attr, value)
        instance.save()

        if categories is not None:
            instance.categories.set(categories)
        if skills_required is not None:
            instance.skills_required.set(skills_required)

        return instance


class ContractSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    job = serializers.UUIDField(source="job.public_id", read_only=True)
    accepted_bid = serializers.UUIDField(source="accepted_bid.public_id", read_only=True)
    hired_version = serializers.UUIDField(source="hired_version.public_id", read_only=True)
    milestones = MilestoneSerializer(source="hired_version.milestones", many=True, read_only=True)
    client = serializers.StringRelatedField(read_only=True)
    client_id = serializers.PrimaryKeyRelatedField(source="client", read_only=True)
    freelancer = serializers.StringRelatedField(read_only=True)
    freelancer_id = serializers.PrimaryKeyRelatedField(source="freelancer", read_only=True)
    job_title = serializers.CharField(source="job.title", read_only=True)
    job_status = serializers.CharField(source="job.status", read_only=True)
    bid_cover_letter = serializers.CharField(source="hired_version.cover_letter", read_only=True)
    estimated_days = serializers.IntegerField(source="hired_version.estimated_days", read_only=True)

    class Meta:
        model = Contract
        fields = [
            "id", "client", "client_id", "freelancer", "freelancer_id",
            "job", "job_title", "job_status", "accepted_bid", "hired_version", "milestones", "bid_cover_letter",
            "estimated_days", "amount", "status", "created_at", "updated_at",
        ]
        read_only_fields = fields

class SnapshotSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    milestones = MilestoneSerializer(many=True, read_only=True)

    class Meta:
        model = ProposalVersion
        fields = ["id", "number", "cover_letter", "proposed_amount", "estimated_days", "budget_type", "milestones"]
        read_only_fields = fields


class NegotiationSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    bid = serializers.UUIDField(source="bid.public_id", read_only=True)
    target_version = SnapshotSerializer(read_only=True)
    response_version = SnapshotSerializer(read_only=True)

    class Meta:
        model = NegotiationRequest
        fields = ["id", "bid", "state", "target_version", "client_comment", "created_at", "response",
                  "response_comment", "response_version", "responded_at", "resolved_at"]
        read_only_fields = fields


class HireRequestSerializer(serializers.Serializer):
    proposal_version_id = PublicUUIDField(required=False)
    negotiation_id = PublicUUIDField(required=False)


class NegotiationHistoryPageSerializer(serializers.Serializer):
    count = serializers.IntegerField()
    next = serializers.URLField(allow_null=True)
    previous = serializers.URLField(allow_null=True)
    results = NegotiationSerializer(many=True)


class NegotiationInputSerializer(serializers.Serializer):
    def to_internal_value(self, data):
        if hasattr(data, "keys"):
            unexpected = set(data.keys()) - self.fields.keys()
            if unexpected:
                raise serializers.ValidationError({key: "Unexpected field." for key in unexpected})
        return super().to_internal_value(data)


class ConditionalRequestSerializer(NegotiationInputSerializer):
    proposal_version_id = PublicUUIDField()
    previous_round_id = PublicUUIDField(required=False, allow_null=True)
    comment = serializers.CharField(max_length=4000)


class CounterTermsSerializer(NegotiationInputSerializer):
    cover_letter = serializers.CharField()
    proposed_amount = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=0)
    estimated_days = serializers.IntegerField(min_value=1, max_value=2147483647)
    milestones = MilestoneSerializer(many=True, allow_empty=False)


class FreelancerResponseSerializer(NegotiationInputSerializer):
    proposal_version_id = PublicUUIDField()
    decision = serializers.ChoiceField(choices=NegotiationRequest.Response.choices)
    comment = serializers.CharField(max_length=4000, required=False, allow_blank=True)
    terms = CounterTermsSerializer(required=False)

    def validate(self, data):
        if ("terms" in data) != (data["decision"] == NegotiationRequest.Response.COUNTER):
            raise serializers.ValidationError({"terms": "Only COUNTER takes terms and requires a complete proposal."})
        return data


class CounterReviewSerializer(NegotiationInputSerializer):
    proposal_version_id = PublicUUIDField()
    decision = serializers.ChoiceField(choices=["AGREE", "DECLINE", "REQUEST_CHANGES"])
    comment = serializers.CharField(max_length=4000, required=False)

    def validate(self, data):
        if ("comment" in data) != (data["decision"] == "REQUEST_CHANGES"):
            raise serializers.ValidationError({"comment": "Supply a new request comment only for REQUEST_CHANGES."})
        return data
