// Provider UI can use a different language from both Chrome and the extension.
// Only look inside the known composer. New send labels must match in full.
export const sendLabel =
  ':is(' +
  [
    'Send',
    'Send message',
    '发送',
    '发送消息',
    '傳送',
    '傳送訊息',
    '發送',
    '發送訊息',
    '送信',
    'メッセージを送信',
    '전송',
    '보내기',
    '메시지 전송',
    '메시지 보내기',
    'Enviar',
    'Enviar mensaje',
  ]
    .map((label) => '[aria-label="' + label + '" i]')
    .join(',') +
  ')'

const prefix = /^(?:(?:remove|quitar|eliminar)\s+|(?:移除|删除|刪除)\s*)/i
const suffix = /(?:\s*を削除|\s+삭제)$/u
export function isRemoveLabel(label: string) {
  return prefix.test(label) || suffix.test(label)
}
export function attachmentName(label: string) {
  return prefix.test(label) ? label.replace(prefix, '') : label.replace(suffix, '').trim()
}
export const uploadFailure =
  /上传失败|上傳失敗|解析失败|解析失敗|upload failed|failed to upload|アップロードに失敗|업로드 실패|error al subir|no se pudo subir/i
