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
        created_at: Utc::now(), last_launched_at: None, launch_count: 0, path_exists: true,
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
    open::that(&tool.entry).map_err(|e| e.to_string())?;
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
    let excluded_dirs = ["node_modules", ".git", ".svn", ".hg", "cache", "caches", "temp", "tmp", "__pycache__", "bin", "obj", "packages", "vendor", "system volume information", "$recycle.bin"];
    let mut results = Vec::new();
    for root_text in paths {
        let root = PathBuf::from(&root_text);
        if !root.is_dir() { continue; }
        for entry in WalkDir::new(&root).max_depth(depth.saturating_add(1)).follow_links(false).into_iter().filter_entry(|e| {
            if e.depth() == 0 { return true; }
            !e.file_name().to_string_lossy().starts_with('.') && !excluded_dirs.iter().any(|name| e.file_name().to_string_lossy().eq_ignore_ascii_case(name))
        }).filter_map(Result::ok) {
            if !entry.file_type().is_file() || !entry.path().extension().is_some_and(|ext| ext.eq_ignore_ascii_case("exe")) { continue; }
            let name = entry.file_name().to_string_lossy().into_owned();
            let lower = name.to_lowercase();
            let reason = if lower.starts_with("uninstall") || lower.starts_with("unins") { Some("卸载程序".to_string()) }
                else if ["updater.exe", "update.exe"].contains(&lower.as_str()) { Some("更新程序".to_string()) }
                else if ["setup.exe", "install.exe", "installer.exe"].contains(&lower.as_str()) { Some("安装程序".to_string()) }
                else { None };
            if reason.is_some() && !show_excluded { continue; }
            let meta = entry.metadata().ok();
            let canonical = entry.path().canonicalize().unwrap_or_else(|_| entry.path().to_path_buf());
            results.push(ScanItem {
                path: entry.path().to_string_lossy().into_owned(),
                folder: entry.path().parent().unwrap_or(&root).to_string_lossy().into_owned(),
                name,
                size: meta.as_ref().map(|m| m.len()).unwrap_or(0),
                modified: meta.and_then(|m| m.modified().ok()).map(DateTime::<Utc>::from),
                excluded: reason.is_some(), reason,
                recommendation: !lower.contains("uninstall") && !lower.contains("setup") && !lower.contains("update"),
                already_added: known.contains(&canonical),
            });
        }
    }
    results.sort_by(|a, b| a.folder.to_lowercase().cmp(&b.folder.to_lowercase()).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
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
        .invoke_handler(tauri::generate_handler![list_tools, add_tool, remove_tool, toggle_favorite, launch_tool, open_folder, scan_paths, reveal_data])
        .run(tauri::generate_context!())
        .expect("failed to run ToolShelf");
}

#[cfg(test)]
mod tests {
    #[test]
    fn default_exclusion_names_are_case_insensitive() {
        for name in ["uninstall.exe", "Unins000.exe", "UPDATER.EXE", "setup.exe", "installer.exe"] {
            let lower = name.to_lowercase();
            let excluded = lower.starts_with("uninstall") || lower.starts_with("unins") || ["updater.exe", "update.exe", "setup.exe", "install.exe", "installer.exe"].contains(&lower.as_str());
            assert!(excluded, "{name} should be excluded by default");
        }
    }
}
