/**
 * Employee-facing labels for denied tool IDs.
 * Keep this function self-contained: the standalone settings script serialises it.
 */
export function formatDeniedTools(tools: readonly string[], chinese: boolean): string {
  const map: Record<string, [string, string]> = {
    bash: ['运行 Bash 命令', 'Run Bash command'],
    pwsh: ['PowerShell', 'PowerShell'],
    run_code: ['运行代码', 'Run code'],
    terminal_open: ['终端会话', 'Terminal sessions'],
    terminal_send: ['终端会话', 'Terminal sessions'],
    terminal_read: ['终端会话', 'Terminal sessions'],
    terminal_signal: ['终端会话', 'Terminal sessions'],
    terminal_close: ['终端会话', 'Terminal sessions'],
    terminal_list: ['终端会话', 'Terminal sessions'],
    write: ['写入文件', 'Write files'],
    edit: ['编辑文件', 'Edit files'],
    str_replace_editor: ['编辑文件', 'Edit files'],
    apply_patch: ['应用补丁', 'Apply patch'],
    web_fetch: ['打开网页', 'Fetch web pages'],
    web_search: ['网页搜索', 'Web search'],
    subagent: ['子智能体', 'Subagents'],
    subagent_fork: ['子智能体', 'Subagents'],
    workflow: ['工作流', 'Workflows'],
  }
  const seen = new Set<string>()
  const labels: string[] = []
  for (const id of tools) {
    const entry = map[id]
    const label = entry === undefined ? id : (chinese ? entry[0] : entry[1])
    if (seen.has(label)) continue
    seen.add(label)
    labels.push(label)
  }
  return labels.join(chinese ? '、' : ', ')
}
