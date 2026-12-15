"""Task form metadata. Validation and authorisation remain server-side."""


def field(name, label, kind="text", required=True, **kwargs):
    return {"name": name, "label": label, "type": kind, "required": required, **kwargs}


def ref(name, label, resource):
    return field(name, label, "reference", resource=resource)


def enum(name, label, values):
    return field(
        name,
        label,
        "select",
        options=[{"value": v, "label": label} for v, label in values],
    )


def qty(name="quantity", label="數量"):
    return field(name, label, "decimal")


def proof():
    return ref("evidence_id", "已檢查的支持文件", "files")


def remarks():
    return field("remarks", "說明／處理依據", "textarea")


def packet():
    return ref("packet_id", "正式訂購單", "packets")


def line():
    return ref("line_id", "原始需求明細", "lines")


def receipt():
    return ref("receipt_id", "實收行／批次", "RECEIPT")


def invoice():
    return ref("invoice_id", "發票", "INVOICE")


def room():
    return enum(
        "room",
        "操作石房",
        [
            (v, room_label)
            for v, room_label in [
                ("LF", "嵐楓"),
                ("GEM_FACTORY", "寶石廠"),
                ("PY", "璞雲"),
                ("HK", "香港"),
            ]
        ],
    )


def unit():
    return field("unit", "計量單位")


FORMS = {
    "activate": {"label": "啟動需求／派發查石", "fields": []},
    "inventory_confirm": {
        "label": "本石房查石及同版簽回",
        "fields": [
            line(),
            room(),
            enum(
                "result",
                "庫存結果",
                [
                    ("NONE", "無庫存"),
                    ("PARTIAL", "部分可用"),
                    ("SUITABLE", "有合適庫存"),
                    ("ALTERNATIVE", "候選替代石"),
                ],
            ),
            qty("available_quantity", "可用數量（無庫存填0）"),
            unit(),
            field("alternative_spec", "替代規格", "textarea", False),
            proof(),
            remarks(),
        ],
    },
    "confirm_alternative": {
        "label": "需求石房確認替代方案",
        "fields": [
            ref("inventory_id", "候選替代記錄", "INVENTORY"),
            enum(
                "decision", "決定", [("ACCEPTED", "確認可替代"), ("REJECTED", "不接受")]
            ),
            proof(),
            remarks(),
        ],
    },
    "internal_finding": {
        "label": "晶石找料／無料通知",
        "fields": [
            line(),
            qty("available_quantity", "可供原料數量（無料填0）"),
            field("qq_reference", "QQ查石／找料參考"),
            field("notification_chain", "庫管／經理／申请员通知鏈", "textarea"),
            proof(),
            remarks(),
        ],
    },
    "allocate_supply": {
        "label": "登記庫存配石／晶石內調",
        "fields": [
            line(),
            room(),
            enum(
                "source", "供料來源", [("STOCK", "現有庫存"), ("INTERNAL", "晶石內調")]
            ),
            qty(),
            unit(),
            field("qq_reference", "內調QQ參考", "text", False),
            field("process_number", "內調流程單號", "text", False),
            field("delivery_number", "內調對貨單號", "text", False),
            field("handover_person", "內調交收人", "text", False),
            field("weight", "內調重量", "decimal", False),
            field("weight_unit", "重量單位", "text", False),
            proof(),
            remarks(),
        ],
    },
    "confirm_supply": {
        "label": "需求石房交收／驗收",
        "fields": [
            ref("supply_id", "供料分配", "SUPPLY"),
            enum(
                "decision",
                "交收結果",
                [("CONFIRMED", "驗收確認"), ("REJECTED", "拒收並保留記錄")],
            ),
            qty(),
            proof(),
            remarks(),
        ],
    },
    "split_purchase": {
        "label": "依本人指派缺口建立正式訂購單",
        "fields": [
            enum(
                "origin",
                "採購來源",
                [("MAINLAND", "大陸"), ("HK", "香港"), ("OVERSEAS", "海外")],
            )
        ],
    },
    "quote": {
        "label": "新增供應商報價（保留歷史）",
        "fields": [
            packet(),
            line(),
            field("supplier_name", "供應商名稱"),
            enum(
                "currency",
                "買價幣種",
                [(c, c) for c in ["HKD", "CNY", "USD", "EUR", "JPY", "GBP"]],
            ),
            qty("price", "買價單價"),
            unit(),
            field("quotation_date", "詢價日期", "date"),
            field("channel", "微信電話／訊息方式"),
            proof(),
            remarks(),
        ],
    },
    "select_quote": {
        "label": "選商、賣價與廠價計算",
        "fields": [
            packet(),
            ref("quote_id", "選定報價", "QUOTE"),
            field("quality_suitable", "明確確認符合品質", "checkbox"),
            field("quality_assessment", "品質判斷", "textarea"),
            field("selection_reason", "非最低價／選商原因", "textarea", False),
            field("comparison_basis", "異幣／單位的比較依據", "textarea", False),
            field("few_quote_reason", "少於三家報價原因", "textarea", False),
            qty("selling_price", "銷售提供的賣價"),
            field("selling_currency", "賣價幣種"),
            field("sales_provider", "賣價提供人"),
            field("sales_date", "賣價確認日", "date"),
        ],
    },
    "submit_a": {
        "label": "整張訂購單送老闆預審",
        "fields": [packet(), proof(), remarks()],
    },
    "approval": {
        "label": "本人審批兩級（整張單）",
        "fields": [
            packet(),
            enum("stage", "文件階段", [("A", "老闆預審"), ("B", "審批主管審批")]),
            enum(
                "decision",
                "審批結果",
                [("APPROVED", "批准"), ("RETURNED", "退回修訂／補件")],
            ),
            proof(),
            remarks(),
        ],
    },
    "submit_b": {"label": "提交同版工單給審批主管審批", "fields": [packet(), proof()]},
    "revise_packet": {
        "label": "受控修訂／拒批後重送",
        "fields": [
            packet(),
            remarks(),
            field("received_change_plan", "已到貨後變更的處理方案", "textarea", False),
            field(
                "line_changes",
                "需要變更的明細（不變可留空）",
                "array",
                False,
                children=[
                    line(),
                    field("description", "新描述", "text", False),
                    field("quantity", "新需求數量", "decimal", False),
                ],
            ),
        ],
    },
    "purchase": {
        "label": "雙審通過後建立購買指令",
        "fields": [packet(), field("reference", "實際訂購參考／單號")],
    },
    "delivery": {
        "label": "送貨單登記及採購到廠通知",
        "fields": [
            packet(),
            field("delivery_note_number", "供應商送貨單號"),
            field("supplier_name", "已批准供應商名稱"),
            enum(
                "mode",
                "送貨方式",
                [
                    ("CUSTOMS", "報關／物流"),
                    ("DIRECT", "寶石供應商直送"),
                    ("LOCAL", "大陸晶石送貨"),
                ],
            ),
            field("identification", "本送貨單的G／D號（晶石可空）", "text", False),
            room(),
            field("notice_method", "通知石房的方式及參考"),
            proof(),
            field("lines", "送貨明細", "array", children=[line(), qty(), unit()]),
        ],
    },
    "receipt": {
        "label": "石房確認實收（不覆寫發貨量）",
        "fields": [
            ref("delivery_id", "送貨單", "DELIVERY"),
            line(),
            qty("quantity", "實際收到數量"),
            unit(),
            field("received_date", "實收日期", "date"),
            qty("weight", "實際重量"),
            field("weight_unit", "重量單位"),
            proof(),
            remarks(),
        ],
    },
    "warehouse": {
        "label": "收發登記入倉單",
        "fields": [receipt(), field("number", "入倉單號"), proof()],
    },
    "quality": {
        "label": "逐批選石／品質結果",
        "fields": [
            receipt(),
            qty("quantity_used", "可留用數量"),
            field("quality_result", "品質結果", "textarea"),
            field("completed_date", "選石完成日", "date"),
            proof(),
            remarks(),
        ],
    },
    "return_stones": {
        "label": "LF／PY本人登記退石",
        "fields": [
            receipt(),
            field("number", "LF／PY退石單號"),
            qty(),
            field("return_date", "寄出日期", "date"),
            proof(),
            remarks(),
        ],
    },
    "confirm_return": {
        "label": "買手確認供應商已收退石",
        "fields": [
            ref("return_id", "退石單", "RETURN"),
            qty("quantity", "供應商實際收退數量"),
            field("received_date", "供應商收退日期", "date"),
            proof(),
            remarks(),
        ],
    },
    "reverse_return": {
        "label": "受控沖銷未結算退石",
        "fields": [ref("return_id", "原退石單", "RETURN"), proof(), remarks()],
    },
    "resolve_difference": {
        "label": "買手復核收貨／退石差異",
        "fields": [
            ref("difference_id", "未結差異", "DIFFERENCE"),
            enum(
                "resolution", "處理方式", [("ACCEPT_ACTUAL", "保留實收事實並接受差異")]
            ),
            proof(),
            remarks(),
        ],
    },
    "settle_receipt": {
        "label": "石房確認有效留用量",
        "fields": [receipt(), proof(), remarks()],
    },
    "notify_invoice": {
        "label": "通知供應商開票／全部留用",
        "fields": [packet(), field("method", "通知方式及參考"), proof(), remarks()],
    },
    "finish_receiving": {
        "label": "確認本訂購單收貨核銷完成",
        "fields": [
            packet(),
            field(
                "shortfall_reason",
                "接受短收／超收的明確原因（如適用）",
                "textarea",
                False,
            ),
        ],
    },
    "invoice_received": {
        "label": "收票员／授權收件人收票",
        "fields": [
            packet(),
            field("number", "發票號碼"),
            field("invoice_date", "發票日期", "date"),
            field("received_date", "收票日期", "date"),
            field("source", "供應商／收件來源"),
        ],
    },
    "invoice_transfer": {
        "label": "核票员／授權人帶廠交接",
        "fields": [
            invoice(),
            field("transfer_date", "帶廠日期", "date"),
            field("reference", "交接參考"),
            proof(),
        ],
    },
    "invoice_upload": {
        "label": "登記發票、帳期及逐行分攤",
        "fields": [
            invoice(),
            field("currency", "發票幣種"),
            qty("amount", "發票總金額"),
            field("term_days", "實際帳期天數", "integer"),
            field("term_source", "帳期來源（其他／海外晶石必填）", "text", False),
            field("comparison_basis", "跨幣種／單位比較依據", "textarea", False),
            proof(),
            field(
                "allocations",
                "發票對實收行核銷分攤",
                "array",
                children=[receipt(), qty()],
            ),
        ],
    },
    "invoice_verify": {
        "label": "工廠本人核對發票",
        "fields": [
            invoice(),
            field(
                "manual_verification_basis",
                "跨幣種／單位人工核對依據",
                "textarea",
                False,
            ),
            proof(),
            remarks(),
        ],
    },
    "supplement": {"label": "補件（原文件永久保留）", "fields": [proof(), remarks()]},
    "request_hk": {"label": "資料齊備，申請香港現場核對", "fields": []},
    "hk_review": {
        "label": "香港本人現場核對及關單",
        "fields": [
            enum(
                "decision",
                "現場結果",
                [("CONFIRMED", "核對完成，確認關單"), ("RETURNED", "退回補件")],
            ),
            proof(),
            remarks(),
        ],
    },
    "resubmit_hk": {"label": "香港補件完成後重新提交", "fields": [proof(), remarks()]},
    "close_supply": {"label": "非外購供料完成結案", "fields": [proof(), remarks()]},
    "note": {"label": "新增非核心更正／備註", "fields": [remarks()]},
}
FORMS["invoice_correct"] = {
    "label": "保留原發票並提交更正版",
    "fields": [
        invoice(),
        remarks(),
        *[f for f in FORMS["invoice_upload"]["fields"] if f["name"] != "invoice_id"],
    ],
}
FORMS["edit_draft"] = {
    "label": "更正需求草稿來源",
    "fields": [
        field("title", "需求標題"),
        field("source_reference", "生產單號", "text", False),
        field("customer", "客戶", "text", False),
        field("style", "款號", "text", False),
    ],
}
FORMS["revise_demand"] = {
    "label": "需求核心修訂（原簽回失效）",
    "fields": [
        line(),
        field("description", "新需求描述"),
        qty("quantity", "新需求量"),
        proof(),
        remarks(),
    ],
}
FORMS["cancel_order"] = {
    "label": "受控取消未訂購／交收需求",
    "fields": [proof(), remarks()],
}
FORMS["cancel_packet"] = {
    "label": "受控取消未實際訂購的正式單",
    "fields": [packet(), proof(), remarks()],
}
FORMS["receipt_correct"] = {
    "label": "實收更正版（原記錄保留）",
    "fields": [
        receipt(),
        qty("quantity", "更正後實收數量"),
        unit(),
        field("received_date", "實收日期", "date"),
        qty("weight", "更正後重量"),
        field("weight_unit", "重量單位"),
        proof(),
        remarks(),
    ],
}
FORMS["reopen_receipt"] = {
    "label": "受控重開品質／留用核對",
    "fields": [receipt(), proof(), remarks()],
}
FORMS["request_invoice_void"] = {
    "label": "買手申請發票沖銷",
    "fields": [invoice(), proof(), remarks()],
}
FORMS["invoice_void"] = {
    "label": "工廠覆核沖銷並釋放核銷占額",
    "fields": [invoice(), proof(), remarks()],
}
FORMS["reverse_supply"] = {
    "label": "需求石房受控沖銷已交收供料",
    "fields": [
        ref("supply_id", "原供料交收", "SUPPLY"),
        field("reference", "交還供料來源／實物處理單號"),
        proof(),
        remarks(),
    ],
}
FORMS["revise_demand"]["fields"] += [
    field("stone_type", "新具體石種", "text", False),
    field("category", "新大類代碼", "text", False),
    field("unit", "新計量單位", "text", False),
]
FORMS["revise_packet"]["fields"][-1]["children"] += [
    field("stone_type", "新具體石種", "text", False),
    field("specification", "新規格", "textarea", False),
]
# Explicit invoice lines and a real many-to-many allocation, not an invoice total
# with an implicit association to the procurement item.
for command in ["invoice_upload", "invoice_correct"]:
    FORMS[command]["fields"] = [
        f for f in FORMS[command]["fields"] if f["name"] != "allocations"
    ]
    FORMS[command]["fields"].append(
        field(
            "invoice_lines",
            "原發票行及實收分攤",
            "array",
            children=[
                field("line_number", "原發票行號"),
                qty("quantity", "該發票行數量"),
                unit(),
                qty("unit_price", "該發票行原單價"),
                field(
                    "allocations",
                    "對應實收行",
                    "array",
                    children=[receipt(), qty("quantity", "本行分攤量")],
                ),
            ],
        )
    )
