from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("jobs", "0007_import_proposal_baselines")]
    operations = [
        migrations.AlterField(
            model_name="contract", name="hired_version",
            field=models.ForeignKey(on_delete=models.PROTECT, related_name="contracts", to="jobs.proposalversion"),
        ),
        migrations.RunSQL(
            """
            CREATE FUNCTION jobs_guard_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                IF TG_OP = 'INSERT' THEN
                    IF NOT EXISTS (
                        SELECT 1 FROM jobs_proposalversion v JOIN jobs_bid b ON b.id = v.bid_id
                        LEFT JOIN jobs_proposalversion head ON head.id = b.current_version_id
                        WHERE v.id = NEW.version_id AND (head.id IS NULL OR v.number > head.number)
                    ) THEN
                        RAISE EXCEPTION 'Cannot append to a published milestone plan' USING ERRCODE = '23514';
                    END IF;
                    RETURN NEW;
                END IF;
                RAISE EXCEPTION 'Published proposal history is immutable' USING ERRCODE = '23514';
            END $$;
            CREATE TRIGGER immutable_version BEFORE UPDATE OR DELETE ON jobs_proposalversion
                FOR EACH ROW EXECUTE FUNCTION jobs_guard_snapshot();
            CREATE TRIGGER immutable_milestone BEFORE INSERT OR UPDATE OR DELETE ON jobs_proposedmilestone
                FOR EACH ROW EXECUTE FUNCTION jobs_guard_snapshot();
            """,
            """
            DROP TRIGGER immutable_milestone ON jobs_proposedmilestone;
            DROP TRIGGER immutable_version ON jobs_proposalversion;
            DROP FUNCTION jobs_guard_snapshot();
            """,
        ),
    ]
