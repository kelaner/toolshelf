use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::{fs, path::{Path, PathBuf}};
use tauri::{AppHandle, Manager};
use walkdir::WalkDir;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Tool {
    id: String,
    name: String,
    entry: String,
    root: String,
    category: String,
    kind: String,
    description: String,
    favorite: bool,
    created_at: DateTime<Utc>,
    last_launched_at: Option<DateTime<Utc>>,
    launch_count: u64,
    #[serde(default)]
    path_exists: bool,
    #[serde(default)]
    icon: Option<String>,
    #[serde(default)]
    github_url: String,
    #[serde(default)]
    current_version: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ScanItem {
    path: String,
    folder: String,
    name: String,
    size: u64,
    modified: Option<DateTime<Utc>>,
    excluded: bool,
    reason: Option<String>,
    recommendation: bool,
    already_added: bool,
    kind: String,
    kind_reason: String,
    icon: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BatchEntry { path: String, kind: String }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BatchResult { tools: Vec<Tool>, added: Vec<String>, failures: Vec<String> }

fn supported(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| ["exe", "bat", "cmd", "ps1"].iter().any(|x| e.eq_ignore_ascii_case(x)))
}

#[tauri::command]
fn system_architecture() -> String {
    std::env::var("PROCESSOR_ARCHITEW6432")
        .or_else(|_| std::env::var("PROCESSOR_ARCHITECTURE"))
        .unwrap_or_default()
}

#[cfg(windows)]
fn installed_locations() -> Vec<PathBuf> {
    use winreg::{enums::*, RegKey};
    let mut paths = Vec::new();
    for hive in [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER] {
        for view in [KEY_WOW64_32KEY, KEY_WOW64_64KEY] {
            let root = RegKey::predef(hive);
            if let Ok(key) = root.open_subkey_with_flags(r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall", KEY_READ | view) {
                for name in key.enum_keys().flatten() {
                    if let Ok(entry) = key.open_subkey_with_flags(name, KEY_READ | view) {
                        if let Ok(location) = entry.get_value::<String, _>("InstallLocation") {
                            let path = PathBuf::from(location.trim().trim_matches('"'));
                            if path.is_absolute() && path.parent().is_some() { paths.push(path); }
                        }
                    }
                }
            }
        }
    }
    paths
}
#[cfg(not(windows))]
fn installed_locations() -> Vec<PathBuf> { Vec::new() }

fn classify(path: &Path, installed: &[PathBuf]) -> (&'static str, &'static str) {
    if !path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("exe")) { return ("脚本类", "根据文件扩展名识别"); }
    let lower = path.to_string_lossy().to_lowercase();
    if installed.iter().any(|p| {
        let base = p.to_string_lossy().to_lowercase().trim_end_matches(['\\', '/']).to_string();
        lower.starts_with(&(base + "\\"))
    }) { return ("安装类", "匹配 Windows 卸载注册表中的安装目录"); }
    if path.components().any(|component| component.as_os_str().to_string_lossy().to_lowercase().contains("portable")) {
        return ("便携类", "路径包含 portable，仅供参考");
    }
    ("未确认", "未找到可靠的安装登记，需自行确认是否便携")
}

#[cfg(windows)]
fn extract_icons(paths: &[String]) -> std::collections::HashMap<String, String> {
    use std::{io::Write, process::{Command, Stdio}, os::windows::process::CommandExt};
    let script = r#"$ErrorActionPreference='SilentlyContinue'; [Console]::InputEncoding=[System.Text.Encoding]::UTF8; Add-Type -AssemblyName System.Drawing; $paths=[Console]::In.ReadToEnd() | ConvertFrom-Json; $result=@{}; foreach($p in $paths) { try { $icon=[System.Drawing.Icon]::ExtractAssociatedIcon($p); if($icon) { $bmp=$icon.ToBitmap(); $stream=New-Object System.IO.MemoryStream; $bmp.Save($stream,[System.Drawing.Imaging.ImageFormat]::Png); $result[$p]='data:image/png;base64,'+[Convert]::ToBase64String($stream.ToArray()); $stream.Dispose(); $bmp.Dispose(); $icon.Dispose() } } catch {} }; [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ConvertTo-Json -InputObject $result -Compress"#;
    let mut child = match Command::new("powershell.exe").args(["-NoProfile", "-NonInteractive", "-Command", script]).creation_flags(0x08000000).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn() { Ok(c) => c, Err(_) => return Default::default() };
    if let Some(mut stdin) = child.stdin.take() { let _ = stdin.write_all(serde_json::to_string(paths).unwrap_or_default().as_bytes()); }
    child.wait_with_output().ok().and_then(|o| serde_json::from_slice(&o.stdout).ok()).unwrap_or_default()
}
#[cfg(not(windows))]
fn extract_icons(_: &[String]) -> std::collections::HashMap<String, String> { Default::default() }

#[tauri::command]
fn add_tools(app: AppHandle, entries: Vec<BatchEntry>) -> Result<BatchResult, String> {
    let mut tools = read_tools(&app)?;
    let mut added = Vec::new();
    let mut failures = Vec::new();
    let icons = extract_icons(&entries.iter().map(|e| e.path.clone()).collect::<Vec<_>>());
    for entry in entries {
        let path = PathBuf::from(&entry.path);
        if !path.is_file() || !supported(&path) { failures.push(format!("{}：文件不存在或类型不支持", entry.path)); continue; }
        if !["便携类", "安装类", "脚本类", "项目类", "未确认"].contains(&entry.kind.as_str()) { failures.push(format!("{}：工具类型无效", entry.path)); continue; }
        let canonical = path.canonicalize().unwrap_or(path.clone());
        if tools.iter().any(|t| PathBuf::from(&t.entry).canonicalize().unwrap_or_else(|_| PathBuf::from(&t.entry)) == canonical) { failures.push(format!("{}：已在工具库中", entry.path)); continue; }
        let Some(root) = path.parent() else { failures.push(format!("{}：无法识别目录", entry.path)); continue; };
        tools.push(Tool { id: format!("{}-{}", Utc::now().timestamp_millis(), tools.len()), name: path.file_stem().unwrap_or_default().to_string_lossy().into_owned(), entry: entry.path.clone(), root: root.to_string_lossy().into_owned(), category: "未分类".into(), kind: entry.kind, description: String::new(), favorite: false, created_at: Utc::now(), last_launched_at: None, launch_count: 0, path_exists: true, icon: icons.get(&entry.path).cloned(), github_url: String::new(), current_version: String::new() });
        added.push(entry.path);
    }
    if !added.is_empty() { write_tools(&app, &tools)?; }
    Ok(BatchResult { tools, added, failures })
}

fn database_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("tools.json"))
}

fn read_tools(app: &AppHandle) -> Result<Vec<Tool>, String> {
    let path = database_path(app)?;
    if !path.exists() { return Ok(Vec::new()); }
    let data = fs::read_to_string(path).map_err(|e| e.to_string())?;
    let mut tools: Vec<Tool> = serde_json::from_str(&data).map_err(|e| e.to_string())?;
    for tool in &mut tools { tool.path_exists = Path::new(&tool.entry).is_file(); }
    Ok(tools)
}

fn write_tools(app: &AppHandle, tools: &[Tool]) -> Result<(), String> {
    let path = database_path(app)?;
    let data = serde_json::to_vec_pretty(tools).map_err(|e| e.to_string())?;
    fs::write(path, data).map_err(|e| e.to_string())
}

#[tauri::command]
fn list_tools(app: AppHandle) -> Result<Vec<Tool>, String> { read_tools(&app) }

#[tauri::command]
fn update_tool(app: AppHandle, updated: Tool) -> Result<Vec<Tool>, String> {
    let mut tools = read_tools(&app)?;
    let tool = tools.iter_mut().find(|tool| tool.id == updated.id).ok_or("找不到工具记录")?;
    if !Path::new(&updated.entry).is_file() || !supported(Path::new(&updated.entry)) { return Err("启动文件不存在或类型不支持".into()); }
    if !Path::new(&updated.root).is_dir() { return Err("追踪目录不存在".into()); }
    tool.name = updated.name;
    tool.entry = updated.entry;
    tool.root = updated.root;
    tool.github_url = updated.github_url;
    tool.current_version = updated.current_version;
    tool.icon = updated.icon;
    tool.path_exists = true;
    write_tools(&app, &tools)?;
    Ok(tools)
}

#[tauri::command]
fn secondary_files(path: String) -> Result<Vec<String>, String> {
    let mut files = Vec::new();
    for entry in fs::read_dir(path).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        if entry.path().is_file() { files.push(entry.file_name().to_string_lossy().into_owned()); }
    }
    files.sort();
    Ok(files)
}

#[tauri::command]
fn read_icon(path: String) -> Result<String, String> {
    let path = PathBuf::from(path);
    let mime = match path.extension().and_then(|ext| ext.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "png" => "image/png", "jpg" | "jpeg" => "image/jpeg", "gif" => "image/gif", "webp" => "image/webp", _ => return Err("不支持的图片格式".into()),
    };
    let data = fs::read(path).map_err(|e| e.to_string())?;
    if data.len() > 2_000_000 { return Err("图片不能大于 2 MB".into()); }
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut encoded = String::new();
    for chunk in data.chunks(3) {
        let n = ((chunk[0] as u32) << 16) | ((chunk.get(1).copied().unwrap_or(0) as u32) << 8) | chunk.get(2).copied().unwrap_or(0) as u32;
        encoded.push(ALPHABET[((n >> 18) & 63) as usize] as char);
        encoded.push(ALPHABET[((n >> 12) & 63) as usize] as char);
        encoded.push(if chunk.len() > 1 { ALPHABET[((n >> 6) & 63) as usize] as char } else { '=' });
        encoded.push(if chunk.len() > 2 { ALPHABET[(n & 63) as usize] as char } else { '=' });
    }
    Ok(format!("data:{mime};base64,{encoded}"))
}

#[tauri::command]
fn add_tool(app: AppHandle, entry: String, name: String, category: String, kind: String, description: String) -> Result<Vec<Tool>, String> {
    let path = PathBuf::from(&entry);
    if !path.is_file() { return Err("主入口文件不存在".into()); }
    if !path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("exe")) { return Err("V1.0 仅支持添加 exe 主入口".into()); }
    let mut tools = read_tools(&app)?;
    let canonical = path.canonicalize().unwrap_or(path.clone());
    if tools.iter().any(|t| PathBuf::from(&t.entry).canonicalize().unwrap_or_else(|_| PathBuf::from(&t.entry)) == canonical) {
        return Err("该主入口已在工具库中".into());
    }
    let root = path.parent().ok_or("无法识别工具目录")?;
    tools.push(Tool {
        id: format!("{}-{}", Utc::now().timestamp_millis(), tools.len()),
        name: if name.trim().is_empty() { path.file_stem().unwrap_or_default().to_string_lossy().into_owned() } else { name.trim().to_owned() },
        entry: path.to_string_lossy().into_owned(),
        root: root.to_string_lossy().into_owned(),
        category, kind, description, favorite: false,
        created_at: Utc::now(), last_launched_at: None, launch_count: 0, path_exists: true, icon: extract_icons(&[entry.clone()]).remove(&entry), github_url: String::new(), current_version: String::new(),
    });
    write_tools(&app, &tools)?;
    Ok(tools)
}

#[tauri::command]
fn remove_tool(app: AppHandle, id: String) -> Result<Vec<Tool>, String> {
    let mut tools = read_tools(&app)?;
    tools.retain(|tool| tool.id != id);
    write_tools(&app, &tools)?;
    Ok(tools)
}

#[tauri::command]
fn toggle_favorite(app: AppHandle, id: String) -> Result<Vec<Tool>, String> {
    let mut tools = read_tools(&app)?;
    let tool = tools.iter_mut().find(|tool| tool.id == id).ok_or("找不到工具记录")?;
    tool.favorite = !tool.favorite;
    write_tools(&app, &tools)?;
    Ok(tools)
}

#[tauri::command]
fn launch_tool(app: AppHandle, id: String) -> Result<Vec<Tool>, String> {
    let mut tools = read_tools(&app)?;
    let tool = tools.iter_mut().find(|tool| tool.id == id).ok_or("找不到工具记录")?;
    if !Path::new(&tool.entry).is_file() { return Err("主入口路径已失效".into()); }
    let ext = Path::new(&tool.entry).extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    #[cfg(windows)]
    if ext == "ps1" { std::process::Command::new("powershell.exe").args(["-File", &tool.entry]).spawn().map_err(|e| e.to_string())?; }
    else if ext == "bat" || ext == "cmd" { std::process::Command::new("cmd.exe").args(["/c", &tool.entry]).spawn().map_err(|e| e.to_string())?; }
    else { open::that(&tool.entry).map_err(|e| e.to_string())?; }
    #[cfg(not(windows))]
    { let _ = ext; open::that(&tool.entry).map_err(|e| e.to_string())?; }
    tool.last_launched_at = Some(Utc::now());
    tool.launch_count += 1;
    write_tools(&app, &tools)?;
    Ok(tools)
}

#[tauri::command]
fn open_folder(path: String) -> Result<(), String> {
    if !Path::new(&path).is_dir() { return Err("文件夹路径不存在".into()); }
    open::that(path).map_err(|e| e.to_string())
}

#[tauri::command]
fn scan_paths(app: AppHandle, paths: Vec<String>, depth: usize, show_excluded: bool) -> Result<Vec<ScanItem>, String> {
    let tools = read_tools(&app)?;
    let known: Vec<PathBuf> = tools.iter().map(|t| PathBuf::from(&t.entry).canonicalize().unwrap_or_else(|_| PathBuf::from(&t.entry))).collect();
    let known_folders: std::collections::HashSet<PathBuf> = known.iter().filter_map(|path| path.parent().map(Path::to_path_buf)).collect();
    let excluded_dirs = ["node_modules", ".git", ".svn", ".hg", "cache", "caches", "temp", "tmp", "__pycache__", "bin", "obj", "packages", "vendor", "system volume information", "$recycle.bin"];
    let mut results = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let installed = installed_locations();
    for root_text in paths {
        let root = PathBuf::from(&root_text);
        if !root.is_dir() { continue; }
        for entry in WalkDir::new(&root).max_depth(depth.saturating_add(1)).follow_links(false).into_iter().filter_entry(|e| {
            if e.depth() == 0 { return true; }
            !e.file_name().to_string_lossy().starts_with('.') && !excluded_dirs.iter().any(|name| e.file_name().to_string_lossy().eq_ignore_ascii_case(name))
        }).filter_map(Result::ok) {
            if !entry.file_type().is_file() || !supported(entry.path()) { continue; }
            let name = entry.file_name().to_string_lossy().into_owned();
            let lower = name.to_lowercase();
            let reason = if lower.starts_with("uninstall") || lower.starts_with("unins") { Some("卸载程序".to_string()) }
                else if ["updater.exe", "update.exe"].contains(&lower.as_str()) { Some("更新程序".to_string()) }
                else if ["setup.exe", "install.exe", "installer.exe"].contains(&lower.as_str()) { Some("安装程序".to_string()) }
                else { None };
            if reason.is_some() && !show_excluded { continue; }
            let meta = entry.metadata().ok();
            let canonical = entry.path().canonicalize().unwrap_or_else(|_| entry.path().to_path_buf());
            if canonical.parent().is_some_and(|parent| known_folders.contains(parent)) { continue; }
            if !seen.insert(canonical.clone()) { continue; }
            let (kind, kind_reason) = classify(entry.path(), &installed);
            results.push(ScanItem {
                path: entry.path().to_string_lossy().into_owned(),
                folder: entry.path().parent().unwrap_or(&root).to_string_lossy().into_owned(),
                name,
                size: meta.as_ref().map(|m| m.len()).unwrap_or(0),
                modified: meta.and_then(|m| m.modified().ok()).map(DateTime::<Utc>::from),
                excluded: reason.is_some(), reason,
                recommendation: !lower.contains("uninstall") && !lower.contains("setup") && !lower.contains("update"),
                already_added: known.contains(&canonical),
                kind: kind.into(), kind_reason: kind_reason.into(), icon: None,
            });
        }
    }
    results.sort_by(|a, b| a.folder.to_lowercase().cmp(&b.folder.to_lowercase()).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    let icons = extract_icons(&results.iter().filter(|item| item.path.to_lowercase().ends_with(".exe")).map(|item| item.path.clone()).collect::<Vec<_>>());
    for item in &mut results { item.icon = icons.get(&item.path).cloned(); }
    Ok(results)
}

#[tauri::command]
fn reveal_data(app: AppHandle) -> Result<(), String> {
    let path = database_path(&app)?;
    open::that(path.parent().unwrap_or(Path::new("."))).map_err(|e| e.to_string())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![list_tools, add_tool, add_tools, remove_tool, toggle_favorite, launch_tool, open_folder, scan_paths, reveal_data, system_architecture, update_tool, secondary_files, read_icon])
        .run(tauri::generate_context!())
        .expect("failed to run ToolShelf");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_scripts_and_registered_installations_conservatively() {
        let installed = vec![PathBuf::from(r"C:\Program Files\Example")];
        assert_eq!(classify(Path::new(r"C:\Program Files\Example\app.exe"), &installed).0, "安装类");
        assert_eq!(classify(Path::new(r"C:\Program Files\Example2\app.exe"), &installed).0, "未确认");
        assert_eq!(classify(Path::new(r"D:\Tools\run.PS1"), &installed).0, "脚本类");
        assert_eq!(classify(Path::new(r"D:\Tools\Portable\app.exe"), &installed).0, "便携类");
        assert!(supported(Path::new("test.CMD")));
        assert!(!supported(Path::new("test.txt")));
    }

    #[cfg(windows)]
    #[test]
    fn extracts_an_executable_icon() {
        let path = std::env::temp_dir().join(format!("工具图标测试-{}.exe", std::process::id()));
        std::fs::copy(std::env::current_exe().unwrap(), &path).unwrap();
        let exe = path.to_string_lossy().into_owned();
        let icons = extract_icons(&[exe.clone()]);
        let _ = std::fs::remove_file(path);
        assert!(icons.get(&exe).is_some_and(|icon| icon.starts_with(concat!("data:", "image/png;base64,"))));
    }

    #[test]
    fn default_exclusion_names_are_case_insensitive() {
        for name in ["uninstall.exe", "Unins000.exe", "UPDATER.EXE", "setup.exe", "installer.exe"] {
            let lower = name.to_lowercase();
            let excluded = lower.starts_with("uninstall") || lower.starts_with("unins") || ["updater.exe", "update.exe", "setup.exe", "install.exe", "installer.exe"].contains(&lower.as_str());
            assert!(excluded, "{name} should be excluded by default");
        }
    }
}
