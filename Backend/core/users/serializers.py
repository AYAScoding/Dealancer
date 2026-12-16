from rest_framework import serializers
from django.contrib.auth.password_validation import validate_password
from .models import CustomUser

import warnings
from io import BytesIO
from pathlib import Path
from uuid import uuid4

from django.core.files.base import ContentFile
from PIL import Image, ImageOps, UnidentifiedImageError


class SafePhotoField(serializers.FileField):
    MAX_BYTES = 2 * 1024 * 1024
    MAX_PIXELS = 12_000_000
    ALLOWED_EXTENSIONS = {".jpg", ".jpeg", ".png"}

    def to_internal_value(self, data):
        upload = super().to_internal_value(data)

        if upload.size > self.MAX_BYTES:
            raise serializers.ValidationError("Photo must be 2 MB or smaller.")
        if Path(upload.name).suffix.lower() not in self.ALLOWED_EXTENSIONS:
            raise serializers.ValidationError("Choose a JPG or PNG photo.")

        try:
            with warnings.catch_warnings():
                warnings.simplefilter("error", Image.DecompressionBombWarning)

                upload.seek(0)
                with Image.open(upload, formats=("JPEG", "PNG")) as probe:
                    if probe.width * probe.height > self.MAX_PIXELS:
                        raise serializers.ValidationError(
                            "Photo dimensions are too large."
                        )
                    if getattr(probe, "n_frames", 1) != 1:
                        raise serializers.ValidationError(
                            "Animated images are not supported."
                        )
                    probe.verify()

                upload.seek(0)
                with Image.open(upload, formats=("JPEG", "PNG")) as decoded:
                    decoded.load()
                    image = ImageOps.exif_transpose(decoded).convert("RGBA")

                image.thumbnail((512, 512), Image.Resampling.LANCZOS)
                clean = Image.new("RGB", image.size, "white")
                clean.paste(image, mask=image.getchannel("A"))

                output = BytesIO()
                clean.save(output, format="JPEG", quality=85, optimize=True)

        except (UnidentifiedImageError, OSError, ValueError,
                Image.DecompressionBombWarning, Image.DecompressionBombError):
            raise serializers.ValidationError("This is not a valid JPG or PNG photo.")

        return ContentFile(output.getvalue(), name=f"{uuid4().hex}.jpg")


class RegisterSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, validators=[validate_password])
    confirm_password = serializers.CharField(write_only=True)

    class Meta:
        model = CustomUser
        fields = ["first_name", "last_name", "email", "role", "password", "confirm_password"]
        # The database enforces uniqueness without disclosing registered email addresses.
        extra_kwargs = {"email": {"validators": []}}

    def validate(self, attrs):
        if attrs["password"] != attrs.pop("confirm_password"):
            raise serializers.ValidationError({"confirm_password": "Passwords do not match."})
        return attrs

    def create(self, validated_data):
        return CustomUser.objects.create_user(**validated_data)


class UserSerializer(serializers.ModelSerializer):
    """Used to return user info after login / in protected endpoints"""
    class Meta:
        model = CustomUser
        fields = ["id", "first_name", "last_name", "email", "role", "is_verified", "is_profile_complete"]
        

from .models import (
    CustomUser, FreelancerProfile, ClientProfile,
    Skill, FreelancerSkill, SkillCategory)


# --- SkillCategory serializer ---
class SkillCategorySerializer(serializers.ModelSerializer):
    class Meta:
        model = SkillCategory
        fields = ["id", "name"]


# --- Skill serializer (read-only, for nested display) ---
class SkillSerializer(serializers.ModelSerializer):
    category = SkillCategorySerializer(read_only=True)

    class Meta:
        model = Skill
        fields = ["id", "name", "category"]


# --- Freelancer Profile ---
def validate_unique_ids(items):
    if len({item.pk for item in items}) != len(items):
        raise serializers.ValidationError("Each ID may appear only once.")
    return items


class FreelancerProfileSerializer(serializers.ModelSerializer):
    photo = SafePhotoField(required=False)
    skills = SkillSerializer(many=True, read_only=True)
    skill_ids = serializers.PrimaryKeyRelatedField(
        queryset=Skill.objects.all(),
        many=True,
        write_only=True,
        required=False,
        source="skills"
    )
    categories = SkillCategorySerializer(many=True, read_only=True)
    category_ids = serializers.PrimaryKeyRelatedField(
        queryset=SkillCategory.objects.all(),
        many=True,
        write_only=True,
        required=False,
        source="categories"
    )

    validate_category_ids = staticmethod(validate_unique_ids)
    validate_skill_ids = staticmethod(validate_unique_ids)

    class Meta:
        model = FreelancerProfile
        fields = [
            "bio",
            "hourly_rate",
            "skills",       # read — returns [{id, name}, ...]
            "skill_ids",    # write — accepts [1, 2, 3]
            "categories",   # read — returns [{id, name}, ...]
            "category_ids", # write — accepts [1, 2, 3]
            "portfolio_url",
            "photo",
            "availability",
            "avg_rating",
            "total_reviews",
        ]
        read_only_fields = ["avg_rating", "total_reviews"]

    def validate(self, data):
        if "categories" not in data and "skills" not in data:
            return data

        # Retrieve categories and skills from input (or fallback to instance)
        categories = data.get("categories")
        if categories is None and self.instance:
            categories = list(self.instance.categories.all())
        elif categories is None:
            categories = []

        skills = data.get("skills")
        if skills is None and self.instance:
            skills = list(self.instance.skills.all())
        elif skills is None:
            skills = []

        # 1. Limit Check: Max 3 skill categories
        if len(categories) > 3:
            raise serializers.ValidationError({"category_ids": "You can choose a maximum of 3 distinct skill categories."})

        # 2. Check that all skills belong to the selected categories
        category_ids_set = {c.id for c in categories}
        skills_by_category = {}
        for skill in skills:
            if not skill.category or skill.category.id not in category_ids_set:
                raise serializers.ValidationError({
                    "skill_ids": f"Skill '{skill.name}' does not belong to any of your selected categories."
                })
            skills_by_category.setdefault(skill.category.id, []).append(skill)

        if category_ids_set - skills_by_category.keys():
            raise serializers.ValidationError({"skill_ids": "Choose at least one skill in each selected category."})

        # 3. Limit Check: Max 5 skills per chosen category
        for cat_id, skills_in_cat in skills_by_category.items():
            if len(skills_in_cat) > 5:
                cat_name = SkillCategory.objects.get(id=cat_id).name
                raise serializers.ValidationError({
                    "skill_ids": f"You can choose a maximum of 5 skills for the '{cat_name}' category."
                })

        return data

    def update(self, instance, validated_data):
        # Handle M2M skills and categories separately
        skills = validated_data.pop("skills", None)
        categories = validated_data.pop("categories", None)

        for attr, value in validated_data.items():
            setattr(instance, attr, value)
        instance.save()

        if categories is not None:
            instance.categories.set(categories)

        if skills is not None:
            # Replace existing skills entirely
            FreelancerSkill.objects.filter(freelancer=instance).delete()
            FreelancerSkill.objects.bulk_create([
                FreelancerSkill(freelancer=instance, skill=skill)
                for skill in skills
            ])

        return instance


# --- Client Profile ---
class ClientProfileSerializer(serializers.ModelSerializer):
    photo = SafePhotoField(required=False)
    class Meta:
        model = ClientProfile
        fields = [
            "company_name",
            "industry",
            "website",
            "photo",
        ]
        
