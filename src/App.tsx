import { useEffect, useMemo, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { Archive, ChevronRight, Compass, Database, FolderOpen, Heart, LayoutGrid, Play, Plus, RefreshCw, Search, Settings, ShieldCheck, Trash2, Wrench, X } from 'lucide-react'

type Tool = { id: string; name: string; entry: string; root: string; category: string; kind: string; description: string; favorite: boolean; createdAt: string; lastLaunchedAt?: string; launchCount: number }
type ScanItem = { path: string; folder: string; name: string; size: number; modified?: string; excluded: boolean; reason?: string; recommendation: boolean; alreadyAdded: boolean }
const navItems = [{ id: 'all', label: '全部工具', icon: LayoutGrid }, { id: 'favorite', label: '我的收藏', icon: Heart }, { id: 'recent', label: '最近使用', icon: RefreshCw }, { id: 'missing', label: '路径失效', icon: ShieldCheck }, { id: 'scanner', label: '扫描器', icon: Compass }]

function App() {
  const [tools, setTools] = useState<Tool[]>([])
  const [active, setActive] = useState('all')
  const [query, setQuery] = useState('')
  const [message, setMessage] = useState('')
  const [scanPaths, setScanPaths] = useState<string[]>([])
  const [scanDepth, setScanDepth] = useState(2)
  const [showExcluded, setShowExcluded] = useState(false)
  const [scanItems, setScanItems] = useState<ScanItem[]>([])
  const [scanning, setScanning] = useState(false)
  const [selected, setSelected] = useState<ScanItem | null>(null)
  const [newName, setNewName] = useState('')
  const [newKind, setNewKind] = useState('便携类')

  useEffect(() => { invoke<Tool[]>('list_tools').then(setTools).catch(showError) }, [])
  const showError = (error: unknown) => setMessage(String(error))
  const notify = (text: string) => { setMessage(text); window.setTimeout(() => setMessage(''), 3200) }
  const refresh = (action: Promise<Tool[]>, success?: string) => action.then((next) => { setTools(next); if (success) notify(success) }).catch(showError)
  const filtered = useMemo(() => tools.filter((tool) => {
    const matchesNav = active === 'all' || (active === 'favorite' && tool.favorite) || (active === 'recent' && tool.lastLaunchedAt) || (active === 'missing' && !tool.entry)
    const haystack = (tool.name + ' ' + tool.entry + ' ' + tool.category + ' ' + tool.kind + ' ' + tool.description).toLowerCase()
    return matchesNav && haystack.includes(query.toLowerCase())
  }), [tools, active, query])
  const addPath = async () => { const selectedPath = await open({ directory: true, multiple: false, title: '选择要扫描的文件夹' }); if (typeof selectedPath === 'string' && !scanPaths.includes(selectedPath)) setScanPaths([...scanPaths, selectedPath]) }
  const runScan = () => { if (!scanPaths.length) return notify('请先添加扫描文件夹'); setScanning(true); invoke<ScanItem[]>('scan_paths', { paths: scanPaths, depth: scanDepth, showExcluded }).then(setScanItems).catch(showError).finally(() => setScanning(false)) }
  const confirmAdd = () => { if (!selected) return; refresh(invoke<Tool[]>('add_tool', { entry: selected.path, name: newName, category: '未分类', kind: newKind, description: '' }), '工具已加入库'); setSelected(null); setNewName('') }
  const launch = (tool: Tool) => refresh(invoke<Tool[]>('launch_tool', { id: tool.id }), '已启动工具')
  const toggleFavorite = (tool: Tool) => refresh(invoke<Tool[]>('toggle_favorite', { id: tool.id }))
  const remove = (tool: Tool) => { if (window.confirm('只删除“' + tool.name + '”的管理记录？实际文件不会被删除。')) refresh(invoke<Tool[]>('remove_tool', { id: tool.id }), '管理记录已删除') }

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark"><Wrench size={18} /></div><div><strong>ToolShelf</strong><span>本地工具管理器</span></div></div>
      <nav>{navItems.map(({ id, label, icon: Icon }) => <button key={id} className={active === id ? 'nav-item active' : 'nav-item'} onClick={() => setActive(id)}><Icon size={17} />{label}{id === 'all' && <em>{tools.length}</em>}</button>)}</nav>
      <div className="sidebar-bottom"><button className="nav-item" onClick={() => setActive('settings')}><Settings size={17} />设置</button><button className="data-link" onClick={() => invoke('reveal_data').catch(showError)}><Database size={15} />打开数据目录</button><small>ToolShelf v0.1.0</small></div>
    </aside>
    <main className="content">
      <header className="topbar"><div><p className="eyebrow">工具工作台</p><h1>{active === 'scanner' ? '扫描器' : active === 'settings' ? '设置' : '我的工具'}</h1></div><div className="top-actions"><label className="search"><Search size={16} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索工具、路径或标签" /></label>{active !== 'scanner' && active !== 'settings' && <button className="primary" onClick={() => setActive('scanner')}><Plus size={17} />添加工具</button>}</div></header>
      {message && <div className="toast"><ShieldCheck size={16} />{message}<button onClick={() => setMessage('')}><X size={15} /></button></div>}
      {active === 'scanner' ? <Scanner scanPaths={scanPaths} setScanPaths={setScanPaths} scanDepth={scanDepth} setScanDepth={setScanDepth} showExcluded={showExcluded} setShowExcluded={setShowExcluded} addPath={addPath} runScan={runScan} scanning={scanning} scanItems={scanItems} setSelected={(item) => { setSelected(item); setNewName(item.name.replace(/\.exe$/i, '')) }} /> : active === 'settings' ? <SettingsPanel /> : <section className="workspace"><div className="section-bar"><div><h2>{active === 'favorite' ? '收藏工具' : active === 'recent' ? '最近使用' : active === 'missing' ? '路径失效' : '全部工具'}</h2><p>{filtered.length ? '共 ' + filtered.length + ' 个工具' : '还没有匹配的工具'}</p></div><button className="ghost" onClick={() => setActive('scanner')}><Compass size={16} />扫描新工具</button></div>{filtered.length ? <div className="tool-grid">{filtered.map((tool) => <ToolCard key={tool.id} tool={tool} onLaunch={launch} onFavorite={toggleFavorite} onRemove={remove} />)}</div> : <EmptyState onScan={() => setActive('scanner')} />}</section>}
    </main>
    {selected && <div className="modal-backdrop" onMouseDown={(e) => e.currentTarget === e.target && setSelected(null)}><div className="modal"><div className="modal-head"><div><p className="eyebrow">确认加入工具库</p><h2>选择主入口</h2></div><button className="icon-btn" onClick={() => setSelected(null)}><X size={18} /></button></div><div className="entry-preview"><Wrench size={20} /><div><strong>{selected.name}</strong><span>{selected.path}</span></div></div><label>工具名称<input value={newName} onChange={(e) => setNewName(e.target.value)} /></label><label>工具类型<select value={newKind} onChange={(e) => setNewKind(e.target.value)}><option>便携类</option><option>安装类</option><option>脚本类</option><option>未确认</option></select></label><div className="modal-actions"><button className="ghost" onClick={() => setSelected(null)}>取消</button><button className="primary" onClick={confirmAdd}>加入工具库</button></div></div></div>}
  </div>
}

function ToolCard({ tool, onLaunch, onFavorite, onRemove }: { tool: Tool; onLaunch: (t: Tool) => void; onFavorite: (t: Tool) => void; onRemove: (t: Tool) => void }) { return <article className="tool-card"><div className="card-top"><div className="tool-icon"><Wrench size={20} /></div><button className={tool.favorite ? 'favorite on' : 'favorite'} onClick={() => onFavorite(tool)} aria-label="收藏"><Heart size={16} fill={tool.favorite ? 'currentColor' : 'none'} /></button></div><div className="tool-info"><h3>{tool.name}</h3><p>{tool.description || '尚未填写工具说明'}</p><div className="chips"><span>{tool.kind}</span><span>{tool.category}</span></div></div><div className="path-row"><span className="status-dot" />路径正常<span className="path-text" title={tool.entry}>{tool.entry}</span></div><div className="card-actions"><button className="primary small" onClick={() => onLaunch(tool)}><Play size={15} fill="currentColor" />启动</button><button className="icon-btn" onClick={() => invoke('open_folder', { path: tool.root }).catch(() => undefined)} title="打开所在文件夹"><FolderOpen size={16} /></button><button className="icon-btn danger-btn" onClick={() => onRemove(tool)} title="删除管理记录"><Trash2 size={16} /></button></div></article> }
function EmptyState({ onScan }: { onScan: () => void }) { return <div className="empty"><div className="empty-icon"><Archive size={24} /></div><h3>工具库还是空的</h3><p>从扫描文件夹开始，选择主入口后再加入管理。</p><button className="primary" onClick={onScan}><Compass size={17} />打开扫描器</button></div> }
function Scanner({ scanPaths, setScanPaths, scanDepth, setScanDepth, showExcluded, setShowExcluded, addPath, runScan, scanning, scanItems, setSelected }: { scanPaths: string[]; setScanPaths: (v: string[]) => void; scanDepth: number; setScanDepth: (v: number) => void; showExcluded: boolean; setShowExcluded: (v: boolean) => void; addPath: () => void; runScan: () => void; scanning: boolean; scanItems: ScanItem[]; setSelected: (v: ScanItem) => void }) { return <section className="scanner-page"><div className="scanner-config"><div className="section-bar"><div><h2>扫描本地工具</h2><p>扫描只负责发现，不会自动添加到工具库。</p></div><button className="primary" onClick={runScan} disabled={scanning}><RefreshCw size={16} className={scanning ? 'spin' : ''} />{scanning ? '扫描中…' : '开始扫描'}</button></div><div className="scan-controls"><div className="control-block"><div className="control-title"><FolderOpen size={16} /><strong>扫描文件夹</strong><button className="link-button" onClick={addPath}>添加路径</button></div>{scanPaths.length ? <div className="path-list">{scanPaths.map((path) => <div className="scan-path" key={path}><span>{path}</span><button onClick={() => setScanPaths(scanPaths.filter((item) => item !== path))}><X size={14} /></button></div>)}</div> : <div className="path-placeholder">添加一个或多个文件夹开始扫描</div>}</div><div className="control-block compact"><label>递归深度<select value={scanDepth} onChange={(e) => setScanDepth(Number(e.target.value))}><option value={0}>仅当前文件夹</option><option value={1}>1 层子目录</option><option value={2}>2 层子目录（推荐）</option><option value={99}>不限制</option></select></label><label className="check"><input type="checkbox" checked={showExcluded} onChange={(e) => setShowExcluded(e.target.checked)} />显示已排除文件</label></div></div></div>{scanItems.length > 0 && <div className="scan-results"><div className="section-bar"><div><h2>扫描结果</h2><p>发现 {scanItems.length} 个 exe 文件，选择主入口后加入工具库。</p></div></div><div className="result-list">{scanItems.map((item) => <div className={item.excluded ? 'result-row excluded' : 'result-row'} key={item.path}><div className="result-icon"><Wrench size={17} /></div><div className="result-main"><strong>{item.name}</strong><span>{item.path}</span></div><div className="result-meta">{item.reason ? <span className="exclude-badge">{item.reason}</span> : item.recommendation ? <span className="recommend-badge">推荐入口</span> : null}{item.alreadyAdded && <span className="added-badge">已加入</span>}</div><button className="ghost small" disabled={item.excluded || item.alreadyAdded} onClick={() => setSelected(item)}>{item.alreadyAdded ? '已加入' : '选择入口'}<ChevronRight size={15} /></button></div>)}</div></div>}</section> }
function SettingsPanel() { return <section className="settings-page"><div className="section-bar"><div><h2>设置</h2><p>首版设置将保持本地保存。</p></div></div><div className="settings-grid"><div className="setting-card"><div className="setting-icon"><ShieldCheck size={18} /></div><div><h3>本地优先</h3><p>工具记录保存在应用数据目录，不依赖在线服务。</p></div></div><div className="setting-card"><div className="setting-icon"><Database size={18} /></div><div><h3>备份与恢复</h3><p>配置备份与恢复功能将在后续版本开放。</p></div></div><div className="setting-card"><div className="setting-icon"><RefreshCw size={18} /></div><div><h3>仓库更新</h3><p>可在工具详情中关联 GitHub、Gitee 或自定义发布页。</p></div></div></div></section> }
export default App
