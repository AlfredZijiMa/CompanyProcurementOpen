"""Task-assignment inbox; old progress broadcasts remain stored but are hidden.

Explicit administrator supplier-review requests remain actionable notifications.
"""

from ..extensions import db
from ..models.prd_v1 import WorkNotification
from .task_notifications import payload

ALIASES = {
    "room-check": (
        "收到查詢工單",
        "查詢工單收到回覆",
        "石房已撤回查詢回覆",
        "查詢催單",
        "石房查詢轉派",
        "石房查詢待接手",
        "石房共同查詢待辦",
    ),
    "named-check": ("具名找料待辦", "具名核對返回修改", "具名找料已回覆"),
    "internal-receive": ("內調發料已撤回", "內部供料待接收", "內調快遞資料已更新"),
    "internal-complete": ("內部供料已驗收，待確認", "內調交收已辦結"),
    "external-signoff": (
        "外購申請待簽回",
        "外購申請收到簽回",
        "外購簽回已撤回",
        "外購簽回催單",
    ),
    "quotation": ("外購申請已提交，待詢價", "詢價資料需修正", "詢價催單"),
    "quotation-review": ("詢價資料已回交", "買手已撤回詢價回交"),
}


def node(notice):
    if payload(notice):
        return "task-assignment:" + str(notice.id)
    title = notice.title
    for key, prefixes in ALIASES.items():
        if title.startswith(prefixes):
            return key
    from .inquiry_approvals import LABELS as approvals

    for stage, label in approvals.items():
        if title.startswith(label) or (
            title.startswith("審批催單") and label in notice.message
        ):
            return "approval:" + stage
    from .inquiry_fulfilment import LABELS as fulfilment, ACTIONS as fulfilment_actions
    from .inquiry_billing import LABELS as billing, ACTIONS as billing_actions

    for family, labels, actions, reminder in [
        ("fulfilment", fulfilment, fulfilment_actions, "採購交收催單"),
        ("billing", billing, billing_actions, "發票／關單催辦"),
    ]:
        for stage, label in labels.items():
            if title.startswith(label) or (
                title.startswith(reminder) and notice.message.startswith(label)
            ):
                return family + ":" + actions.get(stage, stage)
    # Unknown notification types stay separate rather than losing a future action.
    return "notice:" + title


def group_key(notice):
    return notice.order_id, node(notice)


def groups(user_id, limit_read=True):
    notices = db.session.scalars(
        db.select(WorkNotification)
        .where(WorkNotification.user_id == user_id, WorkNotification.active.is_(True))
        .order_by(WorkNotification.created_at.desc(), WorkNotification.id.desc())
    ).all()
    result = {}
    for notice in notices:
        # Legacy progress broadcasts remain stored but no longer fill the inbox.
        if not payload(notice) and notice.title != "供應商名錄待審核":
            continue
        result.setdefault(group_key(notice), []).append(notice)
    ordered = sorted(
        result.values(),
        key=lambda members: (
            all(n.read_at is not None for n in members),
            -members[0].created_at.timestamp(),
            -members[0].id,
        ),
    )
    unread = [m for m in ordered if any(n.read_at is None for n in m)]
    read = [m for m in ordered if all(n.read_at is not None for n in m)]
    return unread + (read[:10] if limit_read else read)
