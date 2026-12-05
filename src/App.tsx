import ScanResults, { recommendedPaths } from './ScanResults'
import { useEffect, useMemo, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { Archive, Compass, Database, FolderOpen, Heart, LayoutGrid, Play, Plus, RefreshCw, Search, Settings, ShieldCheck, Trash2, Wrench, X } from 'lucide-react'

type Tool = { id: string; name: string; entry: string; root: string; category: string; kind: string; description: string; favorite: boolean; createdAt: string; lastLaunchedAt?: string; launchCount: number; pathExists: boolean; icon?: string; githubUrl: string; currentVersion: string }
type ScanItem = { path: string; folder: string; name: string; size: number; modified?: string; excluded: boolean; reason?: string; recommendation: boolean; alreadyAdded: boolean; kind: string; kindReason: string; icon?: string }
const navItems = [{ id: 'all', label: '全部工具', icon: LayoutGrid }, { id: 'favorite', label: '我的收藏', icon: Heart }, { id: 'recent', label: '最近使用', icon: RefreshCw }, { id: 'missing', label: '路径失效', icon: ShieldCheck }, { id: 'scanner', label: '扫描器', icon: Compass }]

function App() {
  const [tools, setTools] = useState<Tool[]>([])
  const [active, setActive] = useState('all')
  const [query, setQuery] = useState('')
  const [message, setMessage] = useState('')
  const [scanPaths, setScanPaths] = useState<string[]>(() => { try { const paths = JSON.parse(localStorage.getItem('scanPaths') || '[]'); return Array.isArray(paths) ? paths.filter((path): path is string => typeof path === 'string') : [] } catch { return [] } })
  const [editing, setEditing] = useState<Tool | null>(null)
  const [scanDepth, setScanDepth] = useState(2)
  const [showExcluded, setShowExcluded] = useState(false)
  const [scanItems, setScanItems] = useState<ScanItem[]>([])
  const [scanning, setScanning] = useState(false)
  const [selectedPaths, setSelectedPaths] = useState<string[]>([])
  const [adding, setAdding] = useState(false)

  useEffect(() => { invoke<Tool[]>('list_tools').then(setTools).catch(showError) }, [])
  useEffect(() => { localStorage.setItem('scanPaths', JSON.stringify(scanPaths)) }, [scanPaths])
  const showError = (error: unknown) => setMessage(String(error))
  const notify = (text: string) => { setMessage(text); window.setTimeout(() => setMessage(''), 3200) }
  const refresh = (action: Promise<Tool[]>, success?: string) => action.then((next) => { setTools(next); if (success) notify(success) }).catch(showError)
  const filtered = useMemo(() => tools.filter((tool) => {
    const matchesNav = active === 'all' || (active === 'favorite' && tool.favorite) || (active === 'recent' && tool.lastLaunchedAt) || (active === 'missing' && !tool.pathExists)
    const haystack = (tool.name + ' ' + tool.entry + ' ' + tool.category + ' ' + tool.kind + ' ' + tool.description).toLowerCase()
    return matchesNav && haystack.includes(query.toLowerCase())
  }), [tools, active, query])
  const addPath = async () => { const selectedPath = await open({ directory: true, multiple: false, title: '选择要扫描的文件夹' }); if (typeof selectedPath === 'string' && !scanPaths.includes(selectedPath)) setScanPaths([...scanPaths, selectedPath]) }
  const runScan = () => { if (!scanPaths.length) return notify('请先添加扫描文件夹'); setScanning(true); Promise.all([invoke<ScanItem[]>('scan_paths', { paths: scanPaths, depth: scanDepth, showExcluded }), invoke<string>('system_architecture').catch(() => '')]).then(([items, architecture]) => { setScanItems(items); setSelectedPaths(recommendedPaths(items, architecture)) }).catch(showError).finally(() => setScanning(false)) }
  const batchAdd = async () => {
    const entries = scanItems.filter(item => selectedPaths.includes(item.path) && !item.excluded && !item.alreadyAdded).map(item => ({ path: item.path, kind: item.kind }))
    if (!entries.length) return
    setAdding(true)
    try {
      const result = await invoke<{ tools: Tool[]; added: string[]; failures: string[] }>('add_tools', { entries })
      setTools(result.tools)
      const addedFolders = new Set(scanItems.filter(item => result.added.includes(item.path)).map(item => item.folder.toLowerCase()))
      setScanItems(items => items.filter(item => !addedFolders.has(item.folder.toLowerCase())))
      setSelectedPaths(paths => paths.filter(path => !scanItems.some(item => item.path === path && addedFolders.has(item.folder.toLowerCase()))))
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
      <div className="sidebar-bottom"><button className="nav-item" onClick={() => setActive('settings')}><Settings size={17} />设置</button><button className="data-link" onClick={() => invoke('reveal_data').catch(showError)}><Database size={15} />打开数据目录</button><small>ToolShelf v0.1.3</small></div>
    </aside>
    <main className="content">
      <header className="topbar"><div><p className="eyebrow">工具工作台</p><h1>{active === 'scanner' ? '扫描器' : active === 'settings' ? '设置' : '我的工具'}</h1></div><div className="top-actions"><label className="search"><Search size={16} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索工具、路径或标签" /></label>{active !== 'scanner' && active !== 'settings' && <button className="primary" onClick={() => setActive('scanner')}><Plus size={17} />添加工具</button>}</div></header>
      {message && <div className="toast"><ShieldCheck size={16} />{message}<button onClick={() => setMessage('')}><X size={15} /></button></div>}
      {active === 'scanner' ? <ScanResults scanPaths={scanPaths} setScanPaths={setScanPaths} scanDepth={scanDepth} setScanDepth={setScanDepth} showExcluded={showExcluded} setShowExcluded={setShowExcluded} addPath={addPath} runScan={runScan} scanning={scanning} scanItems={scanItems} setScanItems={setScanItems} selectedPaths={selectedPaths} setSelectedPaths={setSelectedPaths} batchAdd={batchAdd} adding={adding} /> : active === 'settings' ? <SettingsPanel /> : <section className="workspace"><div className="section-bar"><div><h2>{active === 'favorite' ? '收藏工具' : active === 'recent' ? '最近使用' : active === 'missing' ? '路径失效' : '全部工具'}</h2><p>{filtered.length ? '共 ' + filtered.length + ' 个工具' : '还没有匹配的工具'}</p></div><button className="ghost" onClick={() => setActive('scanner')}><Compass size={16} />扫描新工具</button></div>{filtered.length ? <div className="tool-grid">{filtered.map((tool) => <ToolCard key={tool.id} tool={tool} onLaunch={launch} onFavorite={toggleFavorite} onRemove={remove} onEdit={setEditing} />)}</div> : <EmptyState onScan={() => setActive('scanner')} />}</section>}
      {editing && <ToolProperties tool={editing} onClose={() => setEditing(null)} onSave={async updated => { try { setTools(await invoke<Tool[]>('update_tool', { updated })); setEditing(null); notify('属性已保存') } catch (error) { showError(error) } }} />}
    </main>
  </div>
}

function ToolCard({ tool, onLaunch, onFavorite, onRemove, onEdit }: { tool: Tool; onLaunch: (t: Tool) => void; onFavorite: (t: Tool) => void; onRemove: (t: Tool) => void; onEdit: (t: Tool) => void }) { return <article className="tool-card"><div className="card-top"><div className="tool-icon">{tool.icon ? <img src={tool.icon} alt="" /> : <Wrench size={20} />}</div><button className={tool.favorite ? 'favorite on' : 'favorite'} onClick={() => onFavorite(tool)} aria-label="收藏"><Heart size={16} fill={tool.favorite ? 'currentColor' : 'none'} /></button></div><div className="tool-info"><h3>{tool.name}</h3><p>{tool.description || '尚未填写工具说明'}</p><div className="chips"><span>{tool.kind}</span><span>{tool.category}</span></div></div><div className="path-row"><span className={tool.pathExists ? 'status-dot' : 'status-dot danger'} />{tool.pathExists ? '路径正常' : '路径失效'}<span className="path-text" title={tool.entry}>{tool.entry}</span></div><div className="card-actions"><button className="primary small" onClick={() => onLaunch(tool)}><Play size={15} fill="currentColor" />启动</button><button className="icon-btn" onClick={() => invoke('open_folder', { path: tool.root }).catch(() => undefined)} title="打开所在文件夹"><FolderOpen size={16} /></button><button className="icon-btn" title="工具属性" onClick={() => onEdit(tool)}><Settings size={16} /></button><button className="icon-btn danger-btn" onClick={() => onRemove(tool)} title="删除管理记录"><Trash2 size={16} /></button></div></article> }
function ToolProperties({ tool, onClose, onSave }: { tool: Tool; onClose: () => void; onSave: (tool: Tool) => void }) {
  const [draft, setDraft] = useState(tool)
  const [tab, setTab] = useState('运行')
  const [files, setFiles] = useState<string[]>([])
  const [fileError, setFileError] = useState('')
  const [release, setRelease] = useState('')
  useEffect(() => { invoke<string[]>('secondary_files', { path: draft.root }).then(list => { setFiles(list); setFileError('') }).catch(error => { setFiles([]); setFileError(String(error)) }) }, [draft.root])
  const selectPath = async (directory: boolean) => { const value = await open({ directory, multiple: false }); if (typeof value === 'string') setDraft(current => directory ? { ...current, root: value } : { ...current, entry: value }) }
  const selectIcon = async () => { const value = await open({ multiple: false, filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }] }); if (typeof value === 'string') { try { const icon = await invoke<string>('read_icon', { path: value }); setDraft(current => ({ ...current, icon })) } catch (error) { setRelease(String(error)) } } }
  const checkRelease = async () => {
    const match = draft.githubUrl.trim().match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i)
    if (!match) { setRelease('请输入 GitHub 仓库地址'); return }
    setRelease('正在查询最新发布版本…')
    try { const response = await fetch('https://api.github.com/repos/' + match[1] + '/' + match[2] + '/releases/latest'); if (!response.ok) throw new Error('请求失败（' + response.status + '）'); const data = await response.json(); setRelease('最新发布版本：' + data.tag_name) } catch (error) { setRelease('查询失败：' + String(error)) }
  }
  return <div className="modal-backdrop"><div className="modal properties"><div className="modal-head"><h2>工具属性 · {tool.name}</h2><button className="icon-btn" onClick={onClose} aria-label="关闭"><X size={16} /></button></div><div className="property-tabs">{['运行', '媒体', '更新'].map(item => <button key={item} className={tab === item ? 'active' : ''} onClick={() => setTab(item)}>{item}</button>)}</div>
    {tab === '运行' && <><label>名称<input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label><label>启动文件<div className="property-path"><input value={draft.entry} onChange={e => setDraft({ ...draft, entry: e.target.value })} /><button className="ghost" onClick={() => selectPath(false)}>选择</button></div></label><label>追踪目录<div className="property-path"><input value={draft.root} onChange={e => setDraft({ ...draft, root: e.target.value })} /><button className="ghost" onClick={() => selectPath(true)}>选择</button></div></label><label>目录文件（当前层）<div className="file-list">{fileError || (files.length ? files.map(file => <div key={file}>{file}</div>) : '没有文件')}</div></label></>}
    {tab === '媒体' && <><label>当前图标</label><div className="entry-preview">{draft.icon ? <img width="32" height="32" src={draft.icon} /> : <Wrench size={24} />}<span>可选择图片作为图标</span><button className="ghost" onClick={selectIcon}>选择图片</button></div></>}
    {tab === '更新' && <><label>GitHub 仓库地址<input placeholder="https://github.com/owner/repository" value={draft.githubUrl} onChange={e => { setDraft({ ...draft, githubUrl: e.target.value }); setRelease('') }} /></label><label>当前版本<input placeholder="例如 v1.0.0" value={draft.currentVersion} onChange={e => setDraft({ ...draft, currentVersion: e.target.value })} /></label><p className="property-note">当前版本需手动填写；查询使用 GitHub 最新正式发布版本。</p><button className="ghost" onClick={checkRelease}>查询最新版本</button>{release && <p className="property-note">{release}</p>}</>}
    <div className="modal-actions"><button className="ghost" onClick={onClose}>取消</button><button className="primary" onClick={() => onSave(draft)}>保存</button></div></div></div>
}
function EmptyState({ onScan }: { onScan: () => void }) { return <div className="empty"><div className="empty-icon"><Archive size={24} /></div><h3>工具库还是空的</h3><p>从扫描文件夹开始，选择主入口后再加入管理。</p><button className="primary" onClick={onScan}><Compass size={17} />打开扫描器</button></div> }
function SettingsPanel() { return <section className="settings-page"><div className="section-bar"><div><h2>设置</h2><p>首版设置将保持本地保存。</p></div></div><div className="settings-grid"><div className="setting-card"><div className="setting-icon"><ShieldCheck size={18} /></div><div><h3>本地优先</h3><p>工具记录保存在应用数据目录，不依赖在线服务。</p></div></div><div className="setting-card"><div className="setting-icon"><Database size={18} /></div><div><h3>备份与恢复</h3><p>配置备份与恢复功能将在后续版本开放。</p></div></div><div className="setting-card"><div className="setting-icon"><RefreshCw size={18} /></div><div><h3>仓库更新</h3><p>可在工具详情中关联 GitHub、Gitee 或自定义发布页。</p></div></div></div></section> }
export default App
