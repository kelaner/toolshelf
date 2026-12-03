import ScanResults from './ScanResults'
import { useEffect, useMemo, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { Archive, Compass, Database, FolderOpen, Heart, LayoutGrid, Play, Plus, RefreshCw, Search, Settings, ShieldCheck, Trash2, Wrench, X } from 'lucide-react'

type Tool = { id: string; name: string; entry: string; root: string; category: string; kind: string; description: string; favorite: boolean; createdAt: string; lastLaunchedAt?: string; launchCount: number; pathExists: boolean; icon?: string }
type ScanItem = { path: string; folder: string; name: string; size: number; modified?: string; excluded: boolean; reason?: string; recommendation: boolean; alreadyAdded: boolean; kind: string; kindReason: string; icon?: string }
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
  const [selectedPaths, setSelectedPaths] = useState<string[]>([])
  const [adding, setAdding] = useState(false)

  useEffect(() => { invoke<Tool[]>('list_tools').then(setTools).catch(showError) }, [])
  const showError = (error: unknown) => setMessage(String(error))
  const notify = (text: string) => { setMessage(text); window.setTimeout(() => setMessage(''), 3200) }
  const refresh = (action: Promise<Tool[]>, success?: string) => action.then((next) => { setTools(next); if (success) notify(success) }).catch(showError)
  const filtered = useMemo(() => tools.filter((tool) => {
    const matchesNav = active === 'all' || (active === 'favorite' && tool.favorite) || (active === 'recent' && tool.lastLaunchedAt) || (active === 'missing' && !tool.pathExists)
    const haystack = (tool.name + ' ' + tool.entry + ' ' + tool.category + ' ' + tool.kind + ' ' + tool.description).toLowerCase()
    return matchesNav && haystack.includes(query.toLowerCase())
  }), [tools, active, query])
  const addPath = async () => { const selectedPath = await open({ directory: true, multiple: false, title: '选择要扫描的文件夹' }); if (typeof selectedPath === 'string' && !scanPaths.includes(selectedPath)) setScanPaths([...scanPaths, selectedPath]) }
  const runScan = () => { if (!scanPaths.length) return notify('请先添加扫描文件夹'); setScanning(true); invoke<ScanItem[]>('scan_paths', { paths: scanPaths, depth: scanDepth, showExcluded }).then(items => { setScanItems(items); setSelectedPaths([]) }).catch(showError).finally(() => setScanning(false)) }
  const batchAdd = async () => {
    const entries = scanItems.filter(item => selectedPaths.includes(item.path) && !item.excluded && !item.alreadyAdded).map(item => ({ path: item.path, kind: item.kind }))
    if (!entries.length) return
    setAdding(true)
    try {
      const result = await invoke<{ tools: Tool[]; added: string[]; failures: string[] }>('add_tools', { entries })
      setTools(result.tools)
      setScanItems(items => items.map(item => result.added.includes(item.path) ? { ...item, alreadyAdded: true } : item))
      setSelectedPaths(paths => paths.filter(path => !result.added.includes(path)))
      setMessage('已加入 ' + result.added.length + ' 项' + (result.failures.length ? '；未加入：' + result.failures.join('；') : ''))
    } catch (error) { showError(error) } finally { setAdding(false) }
  }
  const launch = (tool: Tool) => refresh(invoke<Tool[]>('launch_tool', { id: tool.id }), '已启动工具')
  const toggleFavorite = (tool: Tool) => refresh(invoke<Tool[]>('toggle_favorite', { id: tool.id }))
  const remove = (tool: Tool) => { if (window.confirm('只删除“' + tool.name + '”的管理记录？实际文件不会被删除。')) refresh(invoke<Tool[]>('remove_tool', { id: tool.id }), '管理记录已删除') }

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark"><Wrench size={18} /></div><div><strong>ToolShelf</strong><span>本地工具管理器</span></div></div>
      <nav>{navItems.map(({ id, label, icon: Icon }) => <button key={id} className={active === id ? 'nav-item active' : 'nav-item'} onClick={() => setActive(id)}><Icon size={17} />{label}{id === 'all' && <em>{tools.length}</em>}</button>)}</nav>
      <div className="sidebar-bottom"><button className="nav-item" onClick={() => setActive('settings')}><Settings size={17} />设置</button><button className="data-link" onClick={() => invoke('reveal_data').catch(showError)}><Database size={15} />打开数据目录</button><small>ToolShelf v0.1.2</small></div>
    </aside>
    <main className="content">
      <header className="topbar"><div><p className="eyebrow">工具工作台</p><h1>{active === 'scanner' ? '扫描器' : active === 'settings' ? '设置' : '我的工具'}</h1></div><div className="top-actions"><label className="search"><Search size={16} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索工具、路径或标签" /></label>{active !== 'scanner' && active !== 'settings' && <button className="primary" onClick={() => setActive('scanner')}><Plus size={17} />添加工具</button>}</div></header>
      {message && <div className="toast"><ShieldCheck size={16} />{message}<button onClick={() => setMessage('')}><X size={15} /></button></div>}
      {active === 'scanner' ? <ScanResults scanPaths={scanPaths} setScanPaths={setScanPaths} scanDepth={scanDepth} setScanDepth={setScanDepth} showExcluded={showExcluded} setShowExcluded={setShowExcluded} addPath={addPath} runScan={runScan} scanning={scanning} scanItems={scanItems} setScanItems={setScanItems} selectedPaths={selectedPaths} setSelectedPaths={setSelectedPaths} batchAdd={batchAdd} adding={adding} /> : active === 'settings' ? <SettingsPanel /> : <section className="workspace"><div className="section-bar"><div><h2>{active === 'favorite' ? '收藏工具' : active === 'recent' ? '最近使用' : active === 'missing' ? '路径失效' : '全部工具'}</h2><p>{filtered.length ? '共 ' + filtered.length + ' 个工具' : '还没有匹配的工具'}</p></div><button className="ghost" onClick={() => setActive('scanner')}><Compass size={16} />扫描新工具</button></div>{filtered.length ? <div className="tool-grid">{filtered.map((tool) => <ToolCard key={tool.id} tool={tool} onLaunch={launch} onFavorite={toggleFavorite} onRemove={remove} />)}</div> : <EmptyState onScan={() => setActive('scanner')} />}</section>}
    </main>
  </div>
}

function ToolCard({ tool, onLaunch, onFavorite, onRemove }: { tool: Tool; onLaunch: (t: Tool) => void; onFavorite: (t: Tool) => void; onRemove: (t: Tool) => void }) { return <article className="tool-card"><div className="card-top"><div className="tool-icon">{tool.icon ? <img src={tool.icon} alt="" /> : <Wrench size={20} />}</div><button className={tool.favorite ? 'favorite on' : 'favorite'} onClick={() => onFavorite(tool)} aria-label="收藏"><Heart size={16} fill={tool.favorite ? 'currentColor' : 'none'} /></button></div><div className="tool-info"><h3>{tool.name}</h3><p>{tool.description || '尚未填写工具说明'}</p><div className="chips"><span>{tool.kind}</span><span>{tool.category}</span></div></div><div className="path-row"><span className={tool.pathExists ? 'status-dot' : 'status-dot danger'} />{tool.pathExists ? '路径正常' : '路径失效'}<span className="path-text" title={tool.entry}>{tool.entry}</span></div><div className="card-actions"><button className="primary small" onClick={() => onLaunch(tool)}><Play size={15} fill="currentColor" />启动</button><button className="icon-btn" onClick={() => invoke('open_folder', { path: tool.root }).catch(() => undefined)} title="打开所在文件夹"><FolderOpen size={16} /></button><button className="icon-btn danger-btn" onClick={() => onRemove(tool)} title="删除管理记录"><Trash2 size={16} /></button></div></article> }
function EmptyState({ onScan }: { onScan: () => void }) { return <div className="empty"><div className="empty-icon"><Archive size={24} /></div><h3>工具库还是空的</h3><p>从扫描文件夹开始，选择主入口后再加入管理。</p><button className="primary" onClick={onScan}><Compass size={17} />打开扫描器</button></div> }
function SettingsPanel() { return <section className="settings-page"><div className="section-bar"><div><h2>设置</h2><p>首版设置将保持本地保存。</p></div></div><div className="settings-grid"><div className="setting-card"><div className="setting-icon"><ShieldCheck size={18} /></div><div><h3>本地优先</h3><p>工具记录保存在应用数据目录，不依赖在线服务。</p></div></div><div className="setting-card"><div className="setting-icon"><Database size={18} /></div><div><h3>备份与恢复</h3><p>配置备份与恢复功能将在后续版本开放。</p></div></div><div className="setting-card"><div className="setting-icon"><RefreshCw size={18} /></div><div><h3>仓库更新</h3><p>可在工具详情中关联 GitHub、Gitee 或自定义发布页。</p></div></div></div></section> }
export default App
