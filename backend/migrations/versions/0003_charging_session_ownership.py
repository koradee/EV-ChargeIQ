"""Give charging sessions an owner and archive unowned legacy records.

Upgrade (one transaction; PostgreSQL DDL is transactional):
  1. lock charging_sessions against concurrent writes
  2. create legacy_charging_sessions
  3. copy every existing record exactly (same id and values) + archived_at
  4. verify counts and every value; any mismatch raises and rolls back
  5. delete the archived records from charging_sessions
  6. add charging_sessions.user_id UUID NOT NULL -> users.id ON DELETE RESTRICT
  7. add ix_sessions_owner_newest, drop the obsolete ix_sessions_newest

Downgrade refuses to run while any user-owned record exists, so private
records can never silently become shared, unauthenticated data. With no
owned records it restores the archive into charging_sessions exactly
(verified) and drops the archive.

The checks are PL/pgSQL DO blocks so they run inside the same transaction
both online and in offline (--sql) mode.
"""
from alembic import op
import sqlalchemy as sa

revision = "0003_charging_session_ownership"
down_revision = "0002_auth_foundation"
branch_labels = None
depends_on = None

DATA_COLUMNS = (
    "id, station_name, external_station_id, charged_at, energy_kwh,"
    " duration_minutes, total_cost_inr, notes, created_at, updated_at"
)
COMPARED = (
    "station_name, external_station_id, charged_at, energy_kwh,"
    " duration_minutes, total_cost_inr, notes, created_at, updated_at"
)


def _row(alias: str) -> str:
    return "(" + ", ".join(f"{alias}.{column.strip()}" for column in COMPARED.split(",")) + ")"


# Raises unless charging_sessions and legacy_charging_sessions hold exactly
# the same ids with identical values. Used after copying in both directions.
VERIFY_IDENTICAL_SQL = f"""
DO $verify$
DECLARE
    source_count bigint;
    archive_count bigint;
    mismatched bigint;
BEGIN
    SELECT count(*) INTO source_count FROM charging_sessions;
    SELECT count(*) INTO archive_count FROM legacy_charging_sessions;
    SELECT count(*) INTO mismatched
      FROM charging_sessions s
      FULL OUTER JOIN legacy_charging_sessions l ON l.id = s.id
     WHERE s.id IS NULL OR l.id IS NULL OR {_row('s')} IS DISTINCT FROM {_row('l')};
    IF source_count <> archive_count OR mismatched <> 0 THEN
        RAISE EXCEPTION USING
            MESSAGE = 'Legacy charging-session copy verification failed ('
                || source_count || ' source rows, ' || archive_count
                || ' archived rows, ' || mismatched || ' mismatched rows). '
                || 'The migration was rolled back; no data was changed.';
    END IF;
END
$verify$
"""

REFUSE_OWNED_DOWNGRADE_SQL = """
DO $refuse$
DECLARE
    owned bigint;
BEGIN
    SELECT count(*) INTO owned FROM charging_sessions;
    IF owned > 0 THEN
        RAISE EXCEPTION USING
            MESSAGE = 'Downgrade refused: charging_sessions contains ' || owned
                || ' user-owned record(s). Downgrading below 0003 would turn private'
                || ' records into shared, unauthenticated data.',
            HINT = 'Back up the database first, then export or delete the owned records'
                || ' explicitly before downgrading. See backend/README.md'
                || ' ("Downgrading migration 0003").';
    END IF;
END
$refuse$
"""


def _create_archive_table() -> None:
    op.create_table(
        "legacy_charging_sessions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("station_name", sa.String(200), nullable=False),
        sa.Column("external_station_id", sa.Integer(), nullable=True),
        sa.Column("charged_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("energy_kwh", sa.Numeric(12, 3), nullable=False),
        sa.Column("duration_minutes", sa.Integer(), nullable=False),
        sa.Column("total_cost_inr", sa.Numeric(12, 2), nullable=False),
        sa.Column("notes", sa.String(2000), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("archived_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint("station_name ~ '[^[:space:]]'", name="ck_legacy_sessions_station_name"),
        sa.CheckConstraint("external_station_id > 0", name="ck_legacy_sessions_external_id"),
        sa.CheckConstraint("energy_kwh > 0 AND energy_kwh < 'Infinity'::numeric", name="ck_legacy_sessions_energy"),
        sa.CheckConstraint("duration_minutes > 0", name="ck_legacy_sessions_duration"),
        sa.CheckConstraint("total_cost_inr >= 0 AND total_cost_inr < 'Infinity'::numeric", name="ck_legacy_sessions_cost"),
        sa.CheckConstraint("isfinite(charged_at)", name="ck_legacy_sessions_charged_at"),
        sa.CheckConstraint("isfinite(created_at) AND isfinite(updated_at) AND updated_at >= created_at", name="ck_legacy_sessions_timestamps"),
        sa.CheckConstraint("isfinite(archived_at)", name="ck_legacy_sessions_archived_at"),
    )


def upgrade() -> None:
    op.execute("LOCK TABLE charging_sessions IN ACCESS EXCLUSIVE MODE")
    _create_archive_table()
    op.execute(
        f"INSERT INTO legacy_charging_sessions ({DATA_COLUMNS}, archived_at)"
        f" SELECT {DATA_COLUMNS}, now() FROM charging_sessions"
    )
    op.execute(VERIFY_IDENTICAL_SQL)
    op.execute("DELETE FROM charging_sessions WHERE id IN (SELECT id FROM legacy_charging_sessions)")

    op.add_column("charging_sessions", sa.Column("user_id", sa.Uuid(), nullable=False))
    op.create_foreign_key(
        "fk_sessions_user_id", "charging_sessions", "users", ["user_id"], ["id"], ondelete="RESTRICT",
    )
    op.create_index("ix_sessions_owner_newest", "charging_sessions", ["user_id", "charged_at", "created_at", "id"])
    op.drop_index("ix_sessions_newest", table_name="charging_sessions")


def downgrade() -> None:
    op.execute("LOCK TABLE charging_sessions IN ACCESS EXCLUSIVE MODE")
    op.execute("LOCK TABLE legacy_charging_sessions IN ACCESS EXCLUSIVE MODE")
    op.execute(REFUSE_OWNED_DOWNGRADE_SQL)

    op.create_index("ix_sessions_newest", "charging_sessions", ["charged_at", "created_at", "id"])
    op.drop_index("ix_sessions_owner_newest", table_name="charging_sessions")
    op.drop_constraint("fk_sessions_user_id", "charging_sessions", type_="foreignkey")
    op.drop_column("charging_sessions", "user_id")

    op.execute(
        f"INSERT INTO charging_sessions ({DATA_COLUMNS})"
        f" SELECT {DATA_COLUMNS} FROM legacy_charging_sessions"
    )
    op.execute(VERIFY_IDENTICAL_SQL)
    op.drop_table("legacy_charging_sessions")
