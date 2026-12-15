type Translate = (text: string, values?: Record<string, unknown>) => string;

// Separate stored system copy from order numbers, personal names and delivery references.
export function notificationCopy(notice: { title: string; message: string }, t: Translate) {
  const heading = notice.title.match(/^(.+?)( · | )([^\s]+)$/);
  const title = heading ? t(heading[1]) + heading[2] + heading[3] : t(notice.title);
  const body = notice.message;
  for (const suffix of [
    "提醒你處理尚未回覆的石料查詢。",
    "提醒你處理尚未完成的待辦。",
    "請你跟進本子單的線下購買。",
  ]) {
    if (body.endsWith(" " + suffix)) {
      return { title, message: t("{name} " + suffix, { name: body.slice(0, -suffix.length - 1) }) };
    }
  }
  const divider = body.indexOf(" · ");
  if (divider >= 0) {
    const reference = body.slice(divider + 3);
    return {
      title,
      message:
        t(body.slice(0, divider)) + " · " + (reference === "已批准訂購資料" ? t(reference) : reference),
    };
  }
  for (const prefix of ["請核對工單申請表｜", "送審已撤回：核對後重新送交"]) {
    if (body.startsWith(prefix))
      return { title, message: t(prefix + "{stage}", { stage: t(body.slice(prefix.length)) }) };
  }
  const approval = body.split("已批准：提交同版工單給");
  if (approval.length === 2)
    return {
      title,
      message: t("{first}已批准：提交同版工單給{next}", { first: t(approval[0]), next: t(approval[1]) }),
    };
  for (const suffix of ["：請處理本批石料。", "：核對整張訂購子單"]) {
    if (body.endsWith(suffix))
      return { title, message: t("{stage}" + suffix, { stage: t(body.slice(0, -suffix.length)) }) };
  }
  return { title, message: t(body) };
}
