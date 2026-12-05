import { Compass, RefreshCw, FolderOpen, Wrench, X } from 'lucide-react'

export type ScanItem = { path: string; folder: string; name: string; size: number; modified?: string; excluded: boolean; reason?: string; recommendation: boolean; alreadyAdded: boolean; kind: string; kindReason: string; icon?: string }
type Props = { scanPaths: string[]; setScanPaths: (v: string[]) => void; scanDepth: number; setScanDepth: (v: number) => void; showExcluded: boolean; setShowExcluded: (v: boolean) => void; addPath: () => void; runScan: () => void; scanning: boolean; scanItems: ScanItem[]; setScanItems: (v: ScanItem[]) => void; selectedPaths: string[]; setSelectedPaths: (v: string[]) => void; batchAdd: () => void; adding: boolean }

function groupByFolder(items: ScanItem[]) {
  const groups = new Map<string, ScanItem[]>()
  for (const item of items) {
    const key = item.folder.replace(/\//g, '\\').toLowerCase()
    const group = groups.get(key) || []
    group.push(item)
    groups.set(key, group)
  }
  return [...groups.values()]
}

function fileArchitecture(name: string): string | undefined {
  const stem = name.replace(/\.[^.]+$/, '').toLowerCase()
  if (/(arm64|aarch64)$/.test(stem)) return 'arm64'
  if (/(x86[_-]64|amd64|x64|win64|64bit)$/.test(stem)) return 'x64'
  if (/(x86|i[3-6]86|win32|32bit)$/.test(stem)) return 'x86'
  return undefined
}

function nativeArchitecture(architecture: string) {
  const systemArch = architecture.toLowerCase()
  return systemArch === 'amd64' ? 'x64' : systemArch === 'arm64' ? 'arm64' : systemArch === 'x86' ? 'x86' : ''
}

function entryScore(item: ScanItem, architecture: string) {
  const name = item.name.replace(/\.[^.]+$/, '').toLowerCase()
  const folder = (item.folder.split(/[\\/]/).filter(Boolean).pop() || '').toLowerCase()
  const normalize = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, '')
  const base = normalize(name)
  const folderBase = normalize(folder.replace(/(?:[\s_-]*v?\d+(?:[._-]\d+)*)$/, ''))
  let score = /\.exe$/i.test(item.name) ? 20 : 0
  if (folderBase && base === folderBase) score += 100
  else if (folderBase && (base.startsWith(folderBase) || folderBase.startsWith(base)) && base.length >= 3) score += 40
  if (/(unins|uninstall|setup|install|update|updater|helper|service|crash|report|collector|tutorial|卸载|安装|更新|教程|恢复|设置)/i.test(name)) score -= 80
  const fileArch = fileArchitecture(item.name)
  const nativeArch = nativeArchitecture(architecture)
  if (fileArch && nativeArch) {
    if (fileArch === nativeArch) score += 15
    else if (fileArch === 'x86' && nativeArch !== 'x86') score -= 15
    else score -= 200
  }
  return score
}

export function recommendedPaths(items: ScanItem[], architecture = '') {
  return groupByFolder(items).flatMap(group => {
    if (group.some(item => item.alreadyAdded)) return []
    const nativeArch = nativeArchitecture(architecture)
    const candidates = group.filter(item => {
      const fileArch = fileArchitecture(item.name)
      return !item.excluded && (!nativeArch || !fileArch || fileArch === nativeArch || (fileArch === 'x86' && nativeArch !== 'x86'))
    })
    candidates.sort((a, b) => entryScore(b, architecture) - entryScore(a, architecture) || a.name.localeCompare(b.name))
    return candidates.length ? [candidates[0].path] : []
  })
}

export default function ScanResults(p: Props) {
  const available = p.scanItems.filter(item => !item.excluded && !item.alreadyAdded)
  const groups = groupByFolder(p.scanItems)
  return <section className="scanner-page">
    <div className="scanner-config">
      <div className="section-bar"><div><h2>扫描本地工具</h2><p>扫描只负责发现，不会自动添加到工具库。</p></div><button className="primary" onClick={p.runScan} disabled={p.scanning}><RefreshCw size={16} className={p.scanning ? 'spin' : ''} />{p.scanning ? '扫描中…' : '开始扫描'}</button></div>
      <div className="scan-controls"><div className="control-block"><div className="control-title"><FolderOpen size={16} /><strong>扫描文件夹</strong><button className="link-button" onClick={p.addPath}>添加路径</button></div>{p.scanPaths.length ? <div className="path-list">{p.scanPaths.map(path => <div className="scan-path" key={path}><span>{path}</span><button aria-label="移除路径" onClick={() => p.setScanPaths(p.scanPaths.filter(item => item !== path))}><X size={14} /></button></div>)}</div> : <div className="path-placeholder">添加一个或多个文件夹开始扫描</div>}</div><div className="control-block compact"><label>递归深度<select value={p.scanDepth} onChange={e => p.setScanDepth(Number(e.target.value))}><option value={0}>仅当前文件夹</option><option value={1}>1 层子目录</option><option value={2}>2 层子目录（推荐）</option><option value={99}>不限制</option></select></label><label className="check"><input type="checkbox" checked={p.showExcluded} onChange={e => p.setShowExcluded(e.target.checked)} />显示已排除文件</label></div></div>
    </div>
    {p.scanItems.length > 0 && <div className="scan-results"><div className="section-bar"><div><h2>扫描结果</h2><p>发现 {p.scanItems.length} 个文件。类型为识别建议，可在列表中修改。</p></div><div className="batch-actions"><label><input type="checkbox" disabled={!available.length || p.adding} checked={available.length > 0 && available.every(item => p.selectedPaths.includes(item.path))} onChange={e => p.setSelectedPaths(e.target.checked ? available.map(item => item.path) : [])} /> 全选可添加项</label><button className="primary" disabled={!p.selectedPaths.length || p.adding} onClick={p.batchAdd}>{p.adding ? '添加中…' : '批量加入（' + p.selectedPaths.length + '）'}</button></div></div>
      {groups.map(group => <div className="result-list" key={group[0].folder}><div className="result-folder"><FolderOpen size={16} /><strong title={group[0].folder}>{group[0].folder}</strong><span>{group.length} 项</span></div>{group.map(item => <div className={item.excluded ? 'result-row excluded' : 'result-row'} key={item.path}><input type="checkbox" aria-label={'选择 ' + item.name} disabled={item.excluded || item.alreadyAdded || p.adding} checked={p.selectedPaths.includes(item.path)} onChange={e => p.setSelectedPaths(e.target.checked ? [...p.selectedPaths, item.path] : p.selectedPaths.filter(path => path !== item.path))} /><div className="result-icon">{item.icon ? <img src={item.icon} alt="" /> : <Wrench size={17} />}</div><div className="result-main"><strong>{item.name}</strong><span>{item.path}</span></div><div className="result-meta">{item.reason && <span className="exclude-badge">{item.reason}</span>}{item.alreadyAdded && <span className="added-badge">已加入</span>}</div><select className="kind-select" aria-label={'工具类型 ' + item.name} title={item.kindReason} value={item.kind} onChange={e => p.setScanItems(p.scanItems.map(row => row.path === item.path ? { ...row, kind: e.target.value } : row))}><option>未确认</option><option>便携类</option><option>安装类</option><option>脚本类</option><option>项目类</option></select></div>)}</div>)}
    </div>}
    {!p.scanItems.length && !p.scanning && <div className="scan-hint"><Compass size={16} /> 扫描支持 EXE、BAT、CMD 和 PS1 文件。</div>}
  </section>
}
