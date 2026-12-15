import { useTranslation } from "../../i18n/LocalizedText";
import { LocalizedText } from "../../i18n/LocalizedText";
import { Button } from "../../components/ActionButton";
import { ExclamationCircleOutlined, SwapOutlined } from "@ant-design/icons";

export default function ClaimHandoff({ room, onRelease }: { room: string; onRelease: () => void }) {
  const translateUi = useTranslation();

  const descriptionId = `claim-handoff-note-${room}`;
  return (
    <section className="claim-handoff" aria-label={translateUi("特殊操作：交接处理权")}>
      <div className="claim-handoff-copy">
        <strong>
          <ExclamationCircleOutlined aria-hidden />
          <LocalizedText text={"特殊操作：交接处理权"} />
        </strong>
        <p id={descriptionId}>
          <LocalizedText
            text={
              "仅在需要交由他人接手时使用。确认后会保存草稿并交出处理权，本页将无法继续提交；不代表已回复工单。"
            }
          />
        </p>
      </div>
      <Button
        className="claim-handoff-button"
        icon={<SwapOutlined aria-hidden />}
        aria-describedby={descriptionId}
        onClick={onRelease}
      >
        <LocalizedText text={"保存并释放／转派"} />
      </Button>
    </section>
  );
}
