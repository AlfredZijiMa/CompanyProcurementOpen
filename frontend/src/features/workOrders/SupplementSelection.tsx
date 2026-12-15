import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Alert, Card, Form, Modal, Space, Steps } from "antd";
import { Button } from "../../components/ActionButton";
import { supplierDisplay } from "./supplierDisplay";
import { useTranslation } from "../../i18n/LocalizedText";
import {
  DeleteQuoteButton,
  QuoteEntryCard,
  RecommendationCard,
  lowestQuoteIndexes,
  useSupplierDirectoryReview,
} from "./QuotationCards";
import type { SupplementState } from "./SupplierSupplements";
import type { Dict } from "./domain";

export const DraftActivity = createContext<(id: string, active: boolean) => void>(() => {});
export function SupplementSelection({
  line,
  unit,
  names,
  pendingNames,
  busy,
  submit,
  saveDraft,
}: {
  line: SupplementState["lines"][number];
  unit: string;
  names: string[];
  pendingNames: string[];
  busy: boolean;
  submit: (values: Dict) => Promise<boolean>;
  saveDraft: (values: Dict) => Promise<boolean>;
}) {
  const t = useTranslation();
  const [form] = Form.useForm();
  const confirmDirectoryReview = useSupplierDirectoryReview(),
    submitting = useRef(false);
  const draft = line.draft;
  const draftStep = draft?.step ?? (draft?.recommended_index != null ? "saved" : "quote");
  const [stage, setStage] = useState<"choose" | "quote" | "saved">(
    draft?.candidates.length ? draftStep : "choose",
  );
  const [chosen, setChosen] = useState<string | undefined>(line.draft?.approved_id);
  const [recommended, setRecommended] = useState<number | undefined>(
    line.draft?.recommended_index ?? undefined,
  );
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const blank = () => ({ line_id: line.id, currency: "USD", unit });
  const initialRows = line.draft?.candidates.length
    ? line.draft.candidates.map((q) => ({ ...q, line_id: line.id }))
    : [blank()];
  const rows = (Form.useWatch("rows", { form, preserve: true }) ?? initialRows) as Dict[];
  const report = useContext(DraftActivity);
  const currentQuote = line.quotes.find((q) => q.current);
  const active = (stage === "choose" && !!chosen) || rows.some((r) => r?.supplier_name || r?.price);
  useEffect(() => {
    report(line.id, active);
    return () => report(line.id, false);
  }, [report, line.id, active]);
  async function persist(entries: Dict[], index?: number, step: "quote" | "saved" = "saved") {
    if (
      !(await saveDraft({
        line_id: line.id,
        candidates: entries,
        recommended_index: index ?? null,
        step,
      }))
    )
      return;
    form.setFieldValue("rows", entries.length ? entries : [blank()]);
    setRecommended(index);
    setChosen(undefined);
    setError("");
    setStage(entries.length ? step : "choose");
  }
  async function save() {
    try {
      await form.validateFields([["rows"]], { recursive: true });
    } catch {
      return;
    }
    await persist(
      form.getFieldValue("rows"),
      stage === "quote" ? undefined : recommended,
      stage === "quote" ? "quote" : "saved",
    );
  }
  async function toggleQuote(id: string | undefined) {
    if (!id || busy) return;
    if (id !== chosen) {
      setChosen(id);
      return;
    }
    if (line.draft?.approved_id && !(await saveDraft({ line_id: line.id, candidates: [] }))) return;
    setChosen(undefined);
    setError("");
  }
  const existing = line.quotes.find((q) => q.quote_id === chosen);
  const proposed =
    stage === "choose" ? existing : recommended === undefined ? undefined : rows[recommended];
  const direct = stage === "choose" && existing?.current;
  function quoteSummary(quote: Dict) {
    return (
      <>
        <strong>{supplierDisplay(quote.supplier_name)}</strong>
        <div>
          {quote.supplier_private
            ? t("已批報價保密，無需填寫單價。")
            : quote.price && quote.currency
              ? String(quote.price) + " " + String(quote.currency) + "／" + String(quote.unit)
              : t("報價未顯示")}
        </div>
      </>
    );
  }
  async function next() {
    try {
      await form.validateFields([["rows"]], { recursive: true });
    } catch {
      return;
    }
    const entries = form.getFieldValue("rows") as Dict[];
    if (!entries.length || entries.some((r) => Number(r.price) <= 0)) {
      setError(t("請填寫有效報價"));
      return;
    }
    await persist(entries, lowestQuoteIndexes(entries, line.id)[0], "saved");
  }
  async function finish() {
    if (busy || submitting.current || !proposed || !currentQuote) return;
    submitting.current = true;
    setConfirming(false);
    try {
      const selection =
        stage === "choose"
          ? { approved_id: chosen }
          : {
              candidates: rows,
              recommended_index: recommended,
              submit_supplier_review: await confirmDirectoryReview(rows, names, pendingNames),
            };
      if (await submit({ line_id: line.id, ...selection })) {
        form.setFieldValue("rows", [blank()]);
        setStage("choose");
        setChosen(undefined);
        setRecommended(undefined);
        setError("");
      }
    } finally {
      submitting.current = false;
    }
  }
  const details = stage === "saved" || (stage === "choose" && !!chosen);
  return (
    <Form
      name={"supplement-" + line.id}
      form={form}
      layout="vertical"
      disabled={busy}
      initialValues={{ rows: initialRows }}
      onFinish={() => {
        if (details && proposed) setConfirming(true);
      }}
    >
      {stage !== "choose" && (
        <Steps
          size="small"
          current={stage === "quote" ? 0 : 1}
          items={[{ title: t("填写并确认报价") }, { title: t("建议采纳供应商") }]}
        />
      )}
      <div className="quotation-recommendations">
        {line.quotes.map((q) => (
          <RecommendationCard
            key={q.quote_id}
            row={{ ...q, selected: stage === "choose" && chosen === q.quote_id }}
            badge={t(stage !== "choose" ? "已有報價・唯讀" : q.current ? "目前採用" : "已有報價")}
            badgeColor={stage === "choose" && q.current ? "blue" : undefined}
            busy={busy || stage !== "choose"}
            onSelect={() => void toggleQuote(q.quote_id)}
          />
        ))}
      </div>
      {stage === "choose" && (
        <Button
          onClick={() => {
            setError("");
            setStage("quote");
          }}
        >
          {t("新增供應商報價")}
        </Button>
      )}
      {stage === "choose" && (
        <Button
          intent="save"
          disabled={busy || !chosen || chosen === line.draft?.approved_id}
          onClick={() => void saveDraft({ line_id: line.id, approved_id: chosen })}
        >
          {t(chosen && chosen === line.draft?.approved_id ? "選擇已保存" : "保存選擇")}
        </Button>
      )}
      {stage !== "choose" && (
        <div hidden={stage !== "quote"}>
          <p>{t("可沿用已有供應商名稱填寫新報價。新報價須經審批主管審批及老闆審批。")}</p>
          <Form.List name="rows">
            {(fields, { add, remove }) => (
              <>
                {fields.map((f, index) => (
                  <QuoteEntryCard
                    key={f.key}
                    index={index}
                    indexInForm={f.name}
                    names={names}
                    busy={busy}
                    onRemove={() => {
                      if (fields.length === 1 && line.draft) void persist([]);
                      else remove(f.name);
                    }}
                  />
                ))}
                <Button block type="dashed" onClick={() => add(blank())}>
                  {t("新增供应商报价")}
                </Button>
              </>
            )}
          </Form.List>
        </div>
      )}
      {error && <Alert type="error" message={error} />}
      {stage === "quote" && (
        <Space>
          <Button onClick={() => setStage("choose")}>{t("返回選擇供應商")}</Button>
          <Button type="primary" onClick={() => void next()}>
            {t("确认报价，下一步建议采纳")}
          </Button>
        </Space>
      )}
      {stage === "saved" && (
        <>
          <div className="supplement-quote-cards">
            {rows.map((row, i) => (
              <Card
                size="small"
                key={i}
                title={t("供应商报价") + " " + (i + 1)}
                extra={
                  <DeleteQuoteButton
                    index={i}
                    onRemove={() =>
                      void persist(
                        rows.filter((_, n) => n !== i),
                        recommended === undefined || recommended === i
                          ? undefined
                          : recommended > i
                            ? recommended - 1
                            : recommended,
                      )
                    }
                  />
                }
              >
                <RecommendationCard
                  row={{ ...row, selected: recommended === i }}
                  lowest={lowestQuoteIndexes(rows, line.id).includes(i)}
                  busy={busy}
                  onSelect={() => setRecommended(i)}
                />
              </Card>
            ))}
          </div>
          <Button onClick={() => setStage("quote")}>{t("返回修改报价")}</Button>
        </>
      )}
      {stage !== "choose" && (
        <Button intent="save" onClick={() => void save()} disabled={!active && !line.draft}>
          {t("保存报价表")}
        </Button>
      )}
      {details && (
        <Button type="primary" htmlType="submit" loading={busy} disabled={!proposed}>
          {t(direct ? "採用已批報價並返回購買" : "提交建議給審批主管審批")}
        </Button>
      )}
      <Modal
        open={confirming}
        centered
        title={t("確認供應商及報價")}
        okText={t(direct ? "確認採用並返回購買" : "確認提交審批")}
        cancelText={t("返回檢查")}
        confirmLoading={busy}
        closable={!busy}
        onCancel={() => {
          if (!busy) setConfirming(false);
        }}
        onOk={() => void finish()}
      >
        {currentQuote && proposed && (
          <dl>
            <dt>{t("目前採用")}</dt>
            <dd>{quoteSummary(currentQuote)}</dd>
            <dt>{t("本次選擇")}</dt>
            <dd>{quoteSummary(proposed)}</dd>
          </dl>
        )}
        <p>{t(direct ? "沿用目前報價，確認後返回購買。" : "確認後交審批主管審批，再由老闆審批。")}</p>
      </Modal>
    </Form>
  );
}
