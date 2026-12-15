"""Functional workspaces, derived from live personal roles rather than stages."""

BUYER_ROLES = ["BUYER_GEMS", "BUYER_CRYSTAL", "BUYER_DIAMOND"]


def topic(key, group, label, description, roles, commands, rooms=None):
    return dict(
        id=key,
        group=group,
        label=label,
        description=description,
        roles=roles,
        commands=commands,
        rooms=rooms or {},
    )


TOPICS = [
    topic(
        "inventory",
        "需求與供料",
        "庫存查詢與簽回",
        "處理石房查詢及外購申請的逐項簽回。",
        ["ROOM"],
        ["inventory_confirm", "inquiry_reply", "external_signoff"],
    ),
    topic(
        "supply",
        "需求與供料",
        "配石與供料交收",
        "確認配石與交收，核對外購簽回及詢價回交資料。",
        ["ROOM"],
        [
            "allocate_supply",
            "confirm_alternative",
            "confirm_supply",
            "reverse_supply",
            "close_supply",
            "internal_receive",
            "external_review",
            "external_submit",
            "quotation_review",
        ],
    ),
    topic(
        "internal",
        "需求與供料",
        "具名找料與內調",
        "晶石及鑽石／寶石／半寶石由指定人員查料，確認可用／可改造、運輸及交收。",
        ["ROOM", "INTERNAL_TRANSFER", *BUYER_ROLES],
        ["internal_finding", "allocate_supply", "internal_check", "internal_complete"],
        {"ROOM": ["GEM_FACTORY"], "INTERNAL_TRANSFER": ["GEM_FACTORY"]},
    ),
    topic(
        "sourcing",
        "採購作業",
        "詢價與選商",
        "接收已完成石房簽回的申購，記錄報價及選商。",
        BUYER_ROLES,
        ["quote", "select_quote", "external_quote", "diamond_request"],
    ),
    topic(
        "ordering",
        "採購作業",
        "訂購與送審",
        "處理採購缺口、提交工單供審批主管審批及老闆最終確認，批准後購買送貨。",
        ["ROOM", "REQUESTER", *BUYER_ROLES],
        [
            "fulfil_purchase",
            "fulfil_dispatch",
            "fulfil_reconcile",
            "fulfil_no_return",
            "approval_submit_a",
            "approval_submit_b",
            "approval_revise",
            "split_purchase",
            "submit_a",
            "submit_b",
            "revise_packet",
            "cancel_packet",
            "purchase",
            "delivery",
            "resolve_difference",
            "request_invoice_void",
        ],
    ),
    topic(
        "boss",
        "審批作業",
        "老闆最終確認",
        "以老闆本人身份核對整張訂購資料，批准或退回。",
        ["BOSS_APPROVER"],
        ["approval", "approval_a", "approval_b", "supplement_boss", "diamond_boss"],
    ),
    topic(
        "final",
        "審批作業",
        "審批主管審批",
        "先核對並批准或退回訂購單，再交老闆最終確認。",
        ["FINAL_APPROVER"],
        ["approval", "approval_a", "approval_b", "supplement_review"],
    ),
    topic(
        "receiving",
        "收貨與退石",
        "收貨、選石與核銷",
        "登記本石房實收與品質，核對有效退石後的留用量。",
        ["ROOM"],
        [
            "diamond_receipt",
            "fulfil_receive",
            "fulfil_identify",
            "fulfil_select",
            "fulfil_settle",
            "receipt",
            "receipt_correct",
            "reopen_receipt",
            "quality",
            "settle_receipt",
        ],
        {"ROOM": ["LF", "PY"]},
    ),
    topic(
        "warehouse",
        "收貨與退石",
        "入倉單登記",
        "將獨立入倉單及證據連結至已收到的石料。",
        ["ROOM", "WAREHOUSE_CLERK"],
        ["fulfil_warehouse", "warehouse"],
    ),
    topic(
        "returns",
        "收貨與退石",
        "退石與供應商交接",
        "依職責辦理LF／PY退石或確認供應商實際收退量。",
        ["ROOM", "RETURN_LF", "RETURN_PY", *BUYER_ROLES],
        [
            "fulfil_return",
            "fulfil_return_confirm",
            "return_stones",
            "reverse_return",
            "confirm_return",
        ],
    ),
    topic(
        "invoice-followup",
        "發票與文件",
        "開票通知與跟進",
        "按有效留用量通知供應商，確認收貨核銷及跟進發票。",
        BUYER_ROLES,
        ["notify_invoice", "finish_receiving"],
    ),
    topic(
        "invoice-receive",
        "發票與文件",
        "發票收件",
        "登記供應商發票號、日期、來源及實際收件日。",
        ["INVOICE_RECEIVER"],
        ["invoice_received"],
    ),
    topic(
        "invoice-transfer",
        "發票與文件",
        "文件帶廠交接",
        "記錄發票帶廠日期、交接參考及支持文件。",
        ["INVOICE_TRANSFER"],
        ["invoice_transfer"],
    ),
    topic(
        "invoice-upload",
        "發票與文件",
        "發票登記與分攤",
        "登記發票明細、價量與實收分攤，核對文件參考；不儲存附件。",
        ["INVOICE_UPLOADER"],
        ["invoice_upload", "invoice_correct"],
    ),
    topic(
        "invoice-verify",
        "發票與文件",
        "工廠發票核對",
        "核對發票價量、幣種與單據，處理受控沖銷覆核。",
        ["INVOICE_VERIFIER"],
        ["invoice_verify", "invoice_void"],
    ),
    topic(
        "hk",
        "香港交接",
        "香港核對與結案",
        "依本人職責提交香港核對、補件重送或現場確認關單。",
        ["HK_CLOSER", *BUYER_ROLES],
        ["request_hk", "resubmit_hk", "hk_review"],
    ),
]


BILLING_TOPICS = {
    "invoice-followup": (
        ["ROOM", "REQUESTER"],
        {
            "fulfil_confirm_transport": BUYER_ROLES,
            "fulfil_confirm_batch": BUYER_ROLES,
            "billing_confirm_papers": BUYER_ROLES,
            "billing_notify": ["ROOM", "REQUESTER"],
            "billing_request_invoice": ["ROOM", "REQUESTER"],
            "billing_buyer_notify": BUYER_ROLES,
        },
    ),
    "invoice-receive": (
        BUYER_ROLES,
        {
            "billing_receive": ["INVOICE_RECEIVER"],
            "billing_submit_invoice": ["INVOICE_RECEIVER", *BUYER_ROLES],
        },
    ),
    "invoice-transfer": ([], {"billing_transfer": ["INVOICE_TRANSFER"]}),
    "invoice-upload": ([], {"billing_register": ["INVOICE_UPLOADER"]}),
    "invoice-verify": (
        ["INVOICE_TRANSFER", "REQUESTER", "ROOM", *BUYER_ROLES],
        {
            "billing_verify": ["INVOICE_VERIFIER", "INVOICE_TRANSFER"],
            "billing_finish_check": [
                "INVOICE_TRANSFER",
                "REQUESTER",
                "ROOM",
                *BUYER_ROLES,
            ],
            "billing_correct_hk": ["INVOICE_VERIFIER"],
        },
    ),
    "hk": ([], {"billing_hk_review": ["HK_CLOSER"], "billing_close": ["HK_CLOSER"]}),
}
# Workspaces are defined before the handoff helpers import the inquiry services.
from .inquiry_owner_tasks import TOPICS as OWNER_HANDOFF_TOPICS  # noqa: E402

for spec in TOPICS:
    if spec["id"] == "receiving":
        spec["rooms"]["ROOM"] = ["LF", "PY", "HK"]
    spec["commands"] += [
        action
        for action, topic_id in OWNER_HANDOFF_TOPICS.items()
        if topic_id == spec["id"]
    ]
    if spec["id"] == "supply":
        spec["roles"].append("REQUESTER")
    if spec["id"] in BILLING_TOPICS:
        roles, actions = BILLING_TOPICS[spec["id"]]
        spec["roles"] = list(dict.fromkeys(spec["roles"] + roles))
        spec["commands"] += list(actions)


def workspaces(user):
    from flask import current_app
    from .prd_v1 import admin, bindings, COMMANDS, ROOMS

    mine = bindings(user)
    result = []
    for spec in TOPICS:
        if current_app.config.get("SIMPLIFIED_BILLING") and spec["id"] in {
            "invoice-transfer",
            "invoice-upload",
            "hk",
        }:
            continue
        matched = {
            b.role
            for b in mine
            if b.role in spec["roles"]
            and (b.role not in spec["rooms"] or b.room in spec["rooms"][b.role])
        }
        if spec["id"] in {"ordering", "invoice-followup"}:
            matched = {
                role
                for role in matched
                if role not in {"ROOM", "REQUESTER"}
                or any(b.role == role and b.room in ROOMS for b in mine)
            }
        if not admin(user) and not matched:
            continue
        extra = {
            "fulfil_purchase": ["ROOM", "REQUESTER", *BUYER_ROLES],
            "fulfil_dispatch": ["ROOM", "REQUESTER", *BUYER_ROLES],
            "fulfil_reconcile": ["ROOM", "REQUESTER"],
            "fulfil_no_return": ["ROOM"],
            "fulfil_warehouse": ["ROOM"],
            "fulfil_return": ["ROOM"],
            "fulfil_return_confirm": ["ROOM"],
            "approval_a": ["BOSS_APPROVER", "FINAL_APPROVER"],
            "approval_b": ["BOSS_APPROVER", "FINAL_APPROVER"],
            **{
                c: BUYER_ROLES
                for c in [
                    "approval_submit_a",
                    "approval_submit_b",
                    "approval_revise",
                    "internal_check",
                    "internal_complete",
                    "external_quote",
                ]
            },
        }
        extra.update(
            {k: v for _, actions in BILLING_TOPICS.values() for k, v in actions.items()}
        )
        extra.update({action: ["ROOM", "REQUESTER"] for action in OWNER_HANDOFF_TOPICS})
        extra.update(
            {
                c: ["ROOM", "REQUESTER", *BUYER_ROLES]
                for c in ["fulfil_close_deliveries", "billing_initialize"]
            }
        )
        extra.update(
            {
                "supplement_review": ["FINAL_APPROVER"],
                "supplement_boss": ["BOSS_APPROVER"],
                "diamond_boss": ["BOSS_APPROVER"],
                "diamond_request": BUYER_ROLES,
                "diamond_receipt": ["ROOM", "REQUESTER"],
            }
        )
        commands = [
            c
            for c in spec["commands"]
            if admin(user)
            or matched.intersection(
                (COMMANDS[c] if c in COMMANDS else {"roles": extra.get(c, ["ROOM"])})[
                    "roles"
                ]
            )
        ]
        if (
            spec["id"] == "supply"
            and not admin(user)
            and not any(
                b.role in {"ROOM", "REQUESTER"} and b.room in ROOMS for b in mine
            )
        ):
            commands = [c for c in commands if c == "allocate_supply"]
        result.append(
            {k: spec[k] for k in ["id", "group", "label", "description"]}
            | {"commands": commands, "read_only": admin(user)}
        )
    return result


def workspace(user, key):
    from .prd_v1 import fail

    result = next((w for w in workspaces(user) if w["id"] == key), None)
    if not result:
        fail("此功能不屬於你的授權職責", 403, "WORKSPACE_SCOPE")
    return result


def can_create(user):
    from .prd_v1 import admin, bindings, ROOMS

    return not admin(user) and any(
        b.role in {"ROOM", "REQUESTER"} and b.room in ROOMS for b in bindings(user)
    )
