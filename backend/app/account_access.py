"""Account responsibilities from SOP v0.2 sections 3 and 5.

Unnamed departments use representative accounts, not invented personal identities.
"""

READ_PERMISSIONS = {"dashboard.read", "procurement.read", "suppliers.read", "rfq.read"}
ROLE_WRITES = {
    "FACTORY_INVOICE": {"invoices.upload", "invoices.verify", "attachments.write"},
    "HK_REVIEWER": {"hk.confirm"},
    "PROCUREMENT": {
        "procurement.write",
        "suppliers.write",
        "attachments.write",
        "invoices.upload",
    },
    "STONE_ROOM": {"inventory.check", "inventory.write", "attachments.write"},
    "APPROVER": {
        "approvals.write",
        "approvals.boss",
        "approvals.hk",
        "attachments.write",
    },
    "BOSS": {"approvals.write", "approvals.boss", "attachments.write"},
    "HK_APPROVER": {"approvals.write", "approvals.hk", "attachments.write"},
    "FINANCE": {"finance.write", "attachments.write"},
    "SALES": {"sales.write", "attachments.write"},
    "HK_DOCUMENTS": {"documents.prepare", "attachments.write"},
    "OPERATOR": {"procurement.write", "attachments.write"},
    "VIEWER": set(),
    "SUPPLIER": set(),
    **{
        f"SITE_{site}": {
            "inventory.check",
            f"inventory.site.{site}",
            "attachments.write",
        }
        for site in ("GEM_FACTORY", "LF", "PY", "HK")
    },
}
EXTRA_ROLE_NAMES = {
    "FACTORY_INVOICE": "工廠發票核對",
    "HK_REVIEWER": "香港現場確認",
    "BOSS": "老闆預審",
    "HK_APPROVER": "香港最終審批",
    "SALES": "銷售",
    "HK_DOCUMENTS": "香港資料整理",
    "OPERATOR": "一般操作人員",
    "SUPPLIER": "外部供應商（待啟用）",
    "SITE_GEM_FACTORY": "寶石廠庫存確認",
    "SITE_LF": "嵐楓庫存確認",
    "SITE_PY": "璞雲庫存確認",
    "SITE_HK": "香港庫存確認",
}
