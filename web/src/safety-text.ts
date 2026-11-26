export function safetyText(value: string | null | undefined): string {
  return value == null ? '未记录安全状态' : value.trim() === '' ? '未提供故障描述（不代表安全确认）' : value;
}
