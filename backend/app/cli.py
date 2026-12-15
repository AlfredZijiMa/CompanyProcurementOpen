import click
from .extensions import db
from .models import (
    User,
    Role,
    Permission,
    InventoryLocation,
    SystemSetting,
)
from .account_access import READ_PERMISSIONS, ROLE_WRITES, EXTRA_ROLE_NAMES

PERMISSIONS = {
    "invoices.upload": "登錄發票及附件",
    "invoices.verify": "工廠發票核對",
    "hk.confirm": "香港現場確認及採購關單",
    "usage.adjust": "以證據及原因調整候選留用量",
    "admin.users": "管理帳戶與登入工作階段",
    "admin.roles": "查看平台身份與流程權限模型",
    "admin.audit": "查看稽核記錄",
    "admin.settings": "管理系統設定",
    "dashboard.read": "查看首頁",
    "procurement.read": "查看採購申請",
    "procurement.write": "建立採購申請",
    "suppliers.read": "查看供應商",
    "suppliers.write": "維護供應商",
    "rfq.read": "預覽詢價單",
    "inventory.write": "庫存、到廠與選石確認",
    "approvals.write": "登錄審批決定及簽署文件",
    "finance.write": "核對發票與財務歸檔",
    "attachments.write": "上傳流程支持文件",
    "inventory.check": "記錄庫存確認",
    "approvals.boss": "老闆預審",
    "approvals.hk": "香港最終審批",
    "sales.write": "提供銷售賣價",
    "documents.prepare": "整理香港上廠財務交接資料",
    **{
        f"inventory.site.{site}": f"庫存確認範圍：{site}"
        for site in ("GEM_FACTORY", "LF", "PY", "HK")
    },
}
ROLE_NAMES = {
    "ADMIN": "管理員",
    "WORK_USER": "正式工單使用者（業務權由具名綁定）",
    "PROCUREMENT": "採購",
    "STONE_ROOM": "石房",
    "APPROVER": "審批人員",
    "FINANCE": "財務",
    "VIEWER": "查閱人員",
    **EXTRA_ROLE_NAMES,
}
ADMIN_PERMISSIONS = {
    "dashboard.read",
    "procurement.read",
    "admin.users",
    "admin.roles",
    "admin.audit",
    "admin.settings",
}


def init_reference_data() -> None:
    for code, name in PERMISSIONS.items():
        if not db.session.scalar(db.select(Permission).where(Permission.code == code)):
            db.session.add(Permission(code=code, name=name))
    db.session.flush()
    permissions = db.session.scalars(db.select(Permission)).all()
    for code, name in ROLE_NAMES.items():
        role = db.session.scalar(db.select(Role).where(Role.code == code))
        if not role:
            role = Role(code=code, name=name)
            db.session.add(role)
        allowed = (
            ADMIN_PERMISSIONS
            if code == "ADMIN"
            else (
                {"dashboard.read", "procurement.read"}
                if code == "WORK_USER"
                else (
                    set()
                    if code == "SUPPLIER"
                    else READ_PERMISSIONS | ROLE_WRITES[code]
                )
            )
        )
        # Reconcile exactly so obsolete grants cannot survive initialization.
        role.permissions = [p for p in permissions if p.code in allowed]
    for code, name in {
        "GEM_FACTORY": "寶石廠",
        "LF": "嵐楓",
        "PY": "璞雲",
        "HK": "香港",
    }.items():
        if not db.session.scalar(
            db.select(InventoryLocation).where(InventoryLocation.code == code)
        ):
            db.session.add(InventoryLocation(code=code, name=name))
    if not db.session.scalar(
        db.select(SystemSetting).where(
            SystemSetting.key == "identification_category_mapping"
        )
    ):
        db.session.add(
            SystemSetting(
                key="identification_category_mapping",
                value={"GEMSTONE": "G", "DIAMOND": "D"},
                description="寶石 G、鑽石 D；到廠時驗證。其餘類別待確認。",
            )
        )
    db.session.commit()


def register_cli(app) -> None:
    @app.cli.command("init-reference")
    def init_reference():
        """Initialize technical roles, permissions, locations and known mappings after migration."""
        init_reference_data()
        click.echo(
            "Reference data initialized (no users or demo transactions created)."
        )

    @app.cli.command("create-admin")
    @click.option("--username", prompt=True)
    @click.option("--display-name", prompt=True)
    @click.password_option(confirmation_prompt=True)
    def create_admin(username: str, display_name: str, password: str):
        """Explicitly provision a real administrator; no automatic production accounts."""
        if (
            not 1 <= len(username.strip()) <= 80
            or not 1 <= len(display_name.strip()) <= 120
            or not 12 <= len(password) <= 256
        ):
            raise click.ClickException(
                "Valid names and a 12–256 character password are required."
            )
        init_reference_data()
        if db.session.scalar(db.select(User).where(User.username == username.strip())):
            raise click.ClickException("Username already exists.")
        user = User(username=username.strip(), display_name=display_name.strip())
        user.set_password(password)
        user.roles = [db.session.scalar(db.select(Role).where(Role.code == "ADMIN"))]
        db.session.add(user)
        db.session.commit()
        click.echo("Administrator created.")
