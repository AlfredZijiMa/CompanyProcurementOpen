"""Account lifecycle and revocable ERP sessions; preserves existing credentials."""
from alembic import op
import sqlalchemy as sa

revision = "20261007_foundation"
down_revision = "20261007_workflow"
branch_labels = None
depends_on = None


def upgrade():
    # Native ADD COLUMN preserves the referenced users table on populated SQLite.
    op.add_column("users", sa.Column("must_change_password", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("users", sa.Column("last_login_at", sa.DateTime(timezone=True)))
    op.create_table("user_sessions",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True)),
        sa.Column("address", sa.String(80)), sa.Column("user_agent", sa.String(300)))
    op.create_index("ix_user_sessions_user_id", "user_sessions", ["user_id"])
    connection = op.get_bind()
    permissions = sa.table("permissions", sa.column("id", sa.Integer), sa.column("code", sa.String), sa.column("name", sa.String))
    admin_id = connection.execute(sa.text("SELECT id FROM roles WHERE code = 'ADMIN'")).scalar()
    for code, name in {"admin.users": "管理帳戶與登入工作階段", "admin.roles": "管理自訂角色與權限",
                       "admin.audit": "查看稽核記錄", "admin.settings": "管理系統設定"}.items():
        identifier = connection.execute(sa.select(permissions.c.id).where(permissions.c.code == code)).scalar()
        if identifier is None:
            connection.execute(permissions.insert().values(code=code, name=name))
            identifier = connection.execute(sa.select(permissions.c.id).where(permissions.c.code == code)).scalar()
        if admin_id:
            connection.execute(sa.text("INSERT INTO role_permissions (role_id, permission_id) SELECT :role, :permission WHERE NOT EXISTS (SELECT 1 FROM role_permissions WHERE role_id=:role AND permission_id=:permission)"), {"role": admin_id, "permission": identifier})


def downgrade():
    connection = op.get_bind()
    for code in ("admin.users", "admin.roles", "admin.audit", "admin.settings"):
        connection.execute(sa.text("DELETE FROM role_permissions WHERE permission_id IN (SELECT id FROM permissions WHERE code=:code)"), {"code": code})
        connection.execute(sa.text("DELETE FROM permissions WHERE code=:code"), {"code": code})
    op.drop_table("user_sessions")
    op.drop_column("users", "last_login_at")
    op.drop_column("users", "must_change_password")
