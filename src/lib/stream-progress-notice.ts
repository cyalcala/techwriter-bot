export function applyStreamProgressNotice(content: string, notice: string, previousNotice?: string): string {
  if (previousNotice && content.includes(previousNotice)) {
    return content.replace(previousNotice, notice);
  }
  const separator = content.length === 0 || content.endsWith('\n\n') ? '' : '\n\n';
  return `${content}${separator}${notice}`;
}
