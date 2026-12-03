# ToolShelf

ToolShelf 是一个本地优先的 Windows 工具管理器，用于扫描分散在不同文件夹中的便携工具，并在用户确认主入口后统一管理。

## 当前版本

首个可运行版本为 0.1.0，包含：

- 多文件夹 .exe 扫描与递归深度设置
- 默认排除卸载程序、安装程序、更新程序和常见依赖目录
- 扫描结果按文件夹展示，用户选择主入口后再入库
- 工具记录的本地 JSON 持久化
- 工具类型、分类、收藏、搜索和最近使用
- 启动工具、打开所在目录、仅删除管理记录
- 简体中文桌面界面

扫描不会自动加入工具库，删除管理记录也不会删除实际文件。

## 本地开发

需要 Node.js、Rust stable MSVC、Windows WebView2 Runtime 和 Visual Studio C++ 构建工具。

开发命令：npm install；npm run dev。

## 构建 Windows 安装包

运行 npm run tauri:build。

产物位于 src-tauri/target/release/bundle/。推送 v* 标签会触发 GitHub Actions 构建并创建 Release。
