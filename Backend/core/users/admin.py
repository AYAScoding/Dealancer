from django.contrib import admin
from django.contrib.auth.admin import UserAdmin
from .models import CustomUser


@admin.register(CustomUser)
class CustomUserAdmin(UserAdmin):
    model = CustomUser
    list_display = ["email", "first_name", "last_name", "role", "is_verified", "is_staff"]
    list_filter = ["role", "is_verified", "is_staff"]
    search_fields = ["email", "first_name", "last_name"]
    ordering = ["email"]

    fieldsets = (
        ("Credentials", {"fields": ("email", "password")}),
        ("Personal Info", {"fields": ("first_name", "last_name")}),
        ("Role & Status", {"fields": ("role", "is_verified")}),
        ("Permissions", {"fields": ("is_staff", "is_superuser", "groups", "user_permissions")}),
        ("Important Dates", {"fields": ("last_login", "date_joined")}),
    )

    add_fieldsets = (
        (None, {
            "classes": ("wide",),
            "fields": ("email", "first_name", "last_name", "role", "password1", "password2"),
        }),
    )

    actions = None

    def has_delete_permission(self, request, obj=None):
        if obj and (obj.posted_jobs.exists() or obj.submitted_bids.exists()
                    or obj.client_contracts.exists() or obj.freelancer_contracts.exists()):
            return False
        return super().has_delete_permission(request, obj)

    def get_readonly_fields(self, request, obj=None):
        if obj:  # editing an existing user
            return ["date_joined", "role"]
        return []
    
from .models import (
    FreelancerProfile, ClientProfile,
    Skill, SkillCategory, FreelancerSkill
)

admin.site.register(FreelancerProfile)
admin.site.register(ClientProfile)
admin.site.register(Skill)
admin.site.register(SkillCategory)