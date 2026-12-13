// Manages the external programs the downloader depends on:
//
//   yt-dlp  - does the actual extraction/downloading (required)
//   ffmpeg  - yt-dlp needs it to convert audio to mp3 and embed cover art (required)
//   js      - a JavaScript runtime yt-dlp uses to solve YouTube's player challenges
//             (recommended; without one YouTube may hide formats or fail outright)
//
// Each tool is resolved in this order:
//   1. an app-managed copy in <app_local_data_dir>/<tool>/ (downloaded by this module)
//   2. a copy already installed on the system (PATH + common install locations)
//
// App-managed copies are fetched from GitHub releases for the current OS/arch and are
// sha256-verified before they are ever made executable.

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncWriteExt;

const USER_AGENT: &str = "tamaureus-app";

// yt-dlp's own docs recommend the nightly channel: YouTube breaks often and fixes land there first
const YTDLP_RELEASE_API: &str =
    "https://api.github.com/repos/yt-dlp/yt-dlp-nightly-builds/releases/latest";
// static, self-contained ffmpeg + ffprobe builds for every desktop platform we target.
// pinned to a tag so an upstream re-release can't change what we download underneath us
const FFMPEG_RELEASE_API: &str =
    "https://api.github.com/repos/eugeneware/ffmpeg-static/releases/tags/b6.1.1";
const DENO_RELEASE_API: &str = "https://api.github.com/repos/denoland/deno/releases/latest";

const CHECKSUMS_ASSET_NAME: &str = "SHA2-256SUMS";

// serializes installs so two clicks can't write the same binary at once
static INSTALL_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Tool {
    Ytdlp,
    Ffmpeg,
    Js,
}

impl Tool {
    const ALL: [Tool; 3] = [Tool::Ytdlp, Tool::Ffmpeg, Tool::Js];

    fn label(self) -> &'static str {
        match self {
            Tool::Ytdlp => "yt-dlp",
            Tool::Ffmpeg => "FFmpeg",
            Tool::Js => "JavaScript runtime",
        }
    }

    fn required(self) -> bool {
        !matches!(self, Tool::Js)
    }

    // folder under app_local_data_dir. "yt-dlp" matches the original location so
    // existing installs keep working
    fn dir_name(self) -> &'static str {
        match self {
            Tool::Ytdlp => "yt-dlp",
            Tool::Ffmpeg => "ffmpeg",
            Tool::Js => "deno",
        }
    }

    // the executable stored in the managed folder
    fn managed_binary(self) -> &'static str {
        match self {
            Tool::Ytdlp => "yt-dlp",
            Tool::Ffmpeg => "ffmpeg",
            Tool::Js => "deno",
        }
    }

    // names to look for on the system, highest priority first.
    // for js this mirrors yt-dlp's own runtime priority (deno > node > bun)
    fn system_candidates(self) -> &'static [&'static str] {
        match self {
            Tool::Ytdlp => &["yt-dlp"],
            Tool::Ffmpeg => &["ffmpeg"],
            Tool::Js => &["deno", "node", "bun"],
        }
    }

    fn release_api(self) -> &'static str {
        match self {
            Tool::Ytdlp => YTDLP_RELEASE_API,
            Tool::Ffmpeg => FFMPEG_RELEASE_API,
            Tool::Js => DENO_RELEASE_API,
        }
    }

    fn version_arg(self) -> &'static str {
        match self {
            Tool::Ffmpeg => "-version",
            _ => "--version",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ToolSource {
    Managed,
    System,
}

#[derive(Debug, Clone)]
pub struct ResolvedTool {
    pub path: PathBuf,
    pub source: ToolSource,
    // which program this is, e.g. "node" for a system js runtime
    pub program: String,
}

#[derive(Debug, Clone, Copy)]
enum Packaging {
    Raw,
    Gzip,
    // the binary lives at this path inside the zip
    Zip(&'static str),
}

#[derive(Debug, Clone)]
struct AssetSpec {
    asset_name: String,
    packaging: Packaging,
    // file name to write into the managed folder (without exe suffix)
    output_name: &'static str,
}

fn exe(name: &str) -> String {
    format!("{}{}", name, std::env::consts::EXE_SUFFIX)
}

// which release assets to download for this OS/arch. None = no prebuilt binary available
fn platform_assets(tool: Tool) -> Option<Vec<AssetSpec>> {
    let os = std::env::consts::OS;
    let arch = std::env::consts::ARCH;

    match tool {
        Tool::Ytdlp => {
            let name = match (os, arch) {
                ("windows", "x86_64") => "yt-dlp.exe",
                ("windows", "aarch64") => "yt-dlp_arm64.exe",
                ("windows", "x86") => "yt-dlp_x86.exe",
                // universal binary: runs natively on both intel and apple silicon
                ("macos", _) => "yt-dlp_macos",
                ("linux", "x86_64") => "yt-dlp_linux",
                ("linux", "aarch64") => "yt-dlp_linux_aarch64",
                _ => return None,
            };
            Some(vec![AssetSpec {
                asset_name: name.to_string(),
                packaging: Packaging::Raw,
                output_name: "yt-dlp",
            }])
        }
        Tool::Ffmpeg => {
            let platform = match (os, arch) {
                // no native arm64 build; windows on arm runs x64 binaries under emulation
                ("windows", "x86_64") | ("windows", "aarch64") => "win32-x64",
                ("macos", "x86_64") => "darwin-x64",
                ("macos", "aarch64") => "darwin-arm64",
                ("linux", "x86_64") => "linux-x64",
                ("linux", "aarch64") => "linux-arm64",
                ("linux", "arm") => "linux-arm",
                _ => return None,
            };
            Some(vec![
                AssetSpec {
                    asset_name: format!("ffmpeg-{platform}.gz"),
                    packaging: Packaging::Gzip,
                    output_name: "ffmpeg",
                },
                AssetSpec {
                    asset_name: format!("ffprobe-{platform}.gz"),
                    packaging: Packaging::Gzip,
                    output_name: "ffprobe",
                },
            ])
        }
        Tool::Js => {
            let triple = match (os, arch) {
                ("windows", "x86_64") => "x86_64-pc-windows-msvc",
                ("windows", "aarch64") => "aarch64-pc-windows-msvc",
                ("macos", "x86_64") => "x86_64-apple-darwin",
                ("macos", "aarch64") => "aarch64-apple-darwin",
                ("linux", "x86_64") => "x86_64-unknown-linux-gnu",
                ("linux", "aarch64") => "aarch64-unknown-linux-gnu",
                _ => return None,
            };
            let entry = if os == "windows" { "deno.exe" } else { "deno" };
            Some(vec![AssetSpec {
                asset_name: format!("deno-{triple}.zip"),
                packaging: Packaging::Zip(entry),
                output_name: "deno",
            }])
        }
    }
}

// ---- paths ----

fn tool_dir(app: &AppHandle, tool: Tool) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join(tool.dir_name()))
}

fn managed_binary_path(app: &AppHandle, tool: Tool) -> Result<PathBuf, String> {
    Ok(tool_dir(app, tool)?.join(exe(tool.managed_binary())))
}

fn version_file_path(app: &AppHandle, tool: Tool) -> Result<PathBuf, String> {
    Ok(tool_dir(app, tool)?.join("version.txt"))
}

fn installed_version(app: &AppHandle, tool: Tool) -> Option<String> {
    let path = version_file_path(app, tool).ok()?;
    std::fs::read_to_string(path)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

// directories to search besides PATH. GUI apps on macOS (and some Linux launchers) get a
// minimal PATH that leaves out Homebrew and per-user install dirs
fn extra_search_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();

    #[cfg(target_os = "macos")]
    {
        dirs.push(PathBuf::from("/opt/homebrew/bin"));
        dirs.push(PathBuf::from("/usr/local/bin"));
        dirs.push(PathBuf::from("/opt/local/bin"));
    }

    #[cfg(unix)]
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        dirs.push(home.join(".local/bin"));
        dirs.push(home.join(".deno/bin"));
        dirs.push(home.join(".bun/bin"));
    }

    #[cfg(target_os = "windows")]
    if let Some(profile) = std::env::var_os("USERPROFILE").map(PathBuf::from) {
        dirs.push(profile.join(".deno").join("bin"));
        dirs.push(profile.join(".bun").join("bin"));
    }

    dirs
}

fn find_on_system(name: &str) -> Option<PathBuf> {
    let file = exe(name);
    let path_dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();

    path_dirs
        .into_iter()
        .chain(extra_search_dirs())
        .map(|dir| dir.join(&file))
        .find(|candidate| candidate.is_file())
}

pub fn resolve_tool(app: &AppHandle, tool: Tool) -> Option<ResolvedTool> {
    if let Ok(managed) = managed_binary_path(app, tool) {
        if managed.is_file() {
            return Some(ResolvedTool {
                path: managed,
                source: ToolSource::Managed,
                program: tool.managed_binary().to_string(),
            });
        }
    }

    tool.system_candidates().iter().find_map(|name| {
        find_on_system(name).map(|path| ResolvedTool {
            path,
            source: ToolSource::System,
            program: name.to_string(),
        })
    })
}

// a Command that never flashes a console window on Windows
pub fn hidden_command(program: &Path) -> tokio::process::Command {
    #[allow(unused_mut)]
    let mut command = tokio::process::Command::new(program);

    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        command.creation_flags(CREATE_NO_WINDOW);
    }

    command
}

// ---- status ----

#[derive(Debug, Serialize, Clone)]
pub struct ToolStatus {
    pub tool: Tool,
    pub label: String,
    pub required: bool,
    pub source: Option<ToolSource>,
    pub program: Option<String>,
    pub path: Option<String>,
    pub version: Option<String>,
    // whether this app can download a copy for the current platform
    pub installable: bool,
}

#[derive(Debug, Serialize, Clone)]
pub struct DependencyStatus {
    pub tools: Vec<ToolStatus>,
    // every required tool is available
    pub ready: bool,
}

fn tool_status(app: &AppHandle, tool: Tool) -> ToolStatus {
    let resolved = resolve_tool(app, tool);
    let version = match resolved.as_ref().map(|r| r.source) {
        Some(ToolSource::Managed) => installed_version(app, tool),
        _ => None,
    };

    ToolStatus {
        tool,
        label: tool.label().to_string(),
        required: tool.required(),
        source: resolved.as_ref().map(|r| r.source),
        program: resolved.as_ref().map(|r| r.program.clone()),
        path: resolved
            .as_ref()
            .map(|r| r.path.to_string_lossy().to_string()),
        version,
        installable: platform_assets(tool).is_some(),
    }
}

#[tauri::command]
pub fn get_download_dependencies(app: AppHandle) -> DependencyStatus {
    let tools: Vec<ToolStatus> = Tool::ALL.iter().map(|t| tool_status(&app, *t)).collect();
    let ready = tools.iter().all(|t| !t.required || t.source.is_some());
    DependencyStatus { tools, ready }
}

// ---- github ----

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
    assets: Vec<GithubAsset>,
}

#[derive(Debug, Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
    size: u64,
    // "sha256:<hex>", provided by GitHub for release assets
    digest: Option<String>,
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())
}

async fn fetch_release(url: &str) -> Result<GithubRelease, String> {
    let res = http_client()?
        .get(url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("could not reach GitHub: {e}"))?;

    if !res.status().is_success() {
        return Err(format!("GitHub API returned status {}", res.status()));
    }

    res.json::<GithubRelease>()
        .await
        .map_err(|e| format!("unexpected GitHub API response: {e}"))
}

// expected sha256 for an asset: GitHub's own digest, falling back to the release's
// SHA2-256SUMS file (which yt-dlp publishes)
async fn expected_hash(release: &GithubRelease, asset: &GithubAsset) -> Result<String, String> {
    if let Some(hex) = asset
        .digest
        .as_deref()
        .and_then(|d| d.strip_prefix("sha256:"))
    {
        return Ok(hex.to_lowercase());
    }

    let sums = release
        .assets
        .iter()
        .find(|a| a.name == CHECKSUMS_ASSET_NAME)
        .ok_or_else(|| format!("no checksum available for {}", asset.name))?;

    let text = http_client()?
        .get(&sums.browser_download_url)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?
        .text()
        .await
        .map_err(|e| e.to_string())?;

    // each line looks like: "<hex hash>  <filename>"
    text.lines()
        .find_map(|line| {
            let mut parts = line.split_whitespace();
            match (parts.next(), parts.next()) {
                (Some(hash), Some(name)) if name == asset.name => Some(hash.to_lowercase()),
                _ => None,
            }
        })
        .ok_or_else(|| format!("no checksum entry found for {}", asset.name))
}

// ---- install ----

#[derive(Debug, Serialize, Clone)]
pub struct ToolInstallProgress {
    pub tool: Tool,
    pub stage: String, // "downloading" | "installing"
    pub downloaded: u64,
    pub total: u64,
}

// (stage, downloaded, total)
type Progress<'a> = &'a (dyn Fn(&str, u64, u64) + Send + Sync);

fn emit_progress(app: &AppHandle, tool: Tool, stage: &str, downloaded: u64, total: u64) {
    let _ = app.emit(
        "tool-install-progress",
        ToolInstallProgress {
            tool,
            stage: stage.to_string(),
            downloaded,
            total,
        },
    );
}

// streams an asset to disk while hashing it, then checks the hash
async fn download_verified(
    progress: Progress<'_>,
    url: &str,
    dest: &Path,
    expected: &str,
    done_before: u64,
    grand_total: u64,
) -> Result<u64, String> {
    let res = http_client()?
        .get(url)
        .send()
        .await
        .map_err(|e| format!("download failed: {e}"))?
        .error_for_status()
        .map_err(|e| format!("download failed: {e}"))?;

    let mut file = tokio::fs::File::create(dest)
        .await
        .map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut downloaded: u64 = 0;
    let mut last_emit: u64 = 0;
    let mut stream = res.bytes_stream();

    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("download interrupted: {e}"))?;
        hasher.update(&chunk);
        file.write_all(&chunk).await.map_err(|e| e.to_string())?;
        downloaded += chunk.len() as u64;

        // ~every 256 KiB is plenty for a progress bar
        if downloaded - last_emit >= 256 * 1024 {
            last_emit = downloaded;
            progress("downloading", done_before + downloaded, grand_total);
        }
    }

    file.flush().await.map_err(|e| e.to_string())?;
    drop(file);

    let actual = hex::encode(hasher.finalize());
    if actual != expected {
        let _ = tokio::fs::remove_file(dest).await;
        return Err(format!(
            "checksum mismatch for {} (expected {expected}, got {actual}); download discarded",
            dest.display()
        ));
    }

    Ok(downloaded)
}

// turns the verified download into the final binary at `out`
fn unpack(packaging: Packaging, archive: &Path, out: &Path) -> Result<(), String> {
    match packaging {
        Packaging::Raw => std::fs::rename(archive, out).map_err(|e| e.to_string()),
        Packaging::Gzip => {
            let input = std::fs::File::open(archive).map_err(|e| e.to_string())?;
            let mut decoder = flate2::read::GzDecoder::new(std::io::BufReader::new(input));
            let mut output = std::fs::File::create(out).map_err(|e| e.to_string())?;
            std::io::copy(&mut decoder, &mut output)
                .map_err(|e| format!("failed to decompress: {e}"))?;
            output.flush().map_err(|e| e.to_string())?;
            let _ = std::fs::remove_file(archive);
            Ok(())
        }
        Packaging::Zip(entry) => {
            let input = std::fs::File::open(archive).map_err(|e| e.to_string())?;
            let mut zip = zip::ZipArchive::new(std::io::BufReader::new(input))
                .map_err(|e| format!("invalid zip: {e}"))?;
            let mut file = zip
                .by_name(entry)
                .map_err(|e| format!("{entry} missing from archive: {e}"))?;
            let mut output = std::fs::File::create(out).map_err(|e| e.to_string())?;
            std::io::copy(&mut file, &mut output)
                .map_err(|e| format!("failed to extract: {e}"))?;
            output.flush().map_err(|e| e.to_string())?;
            drop(file);
            drop(zip);
            let _ = std::fs::remove_file(archive);
            Ok(())
        }
    }
}

#[cfg(unix)]
fn make_executable(path: &Path) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755))
        .map_err(|e| e.to_string())
}

#[cfg(not(unix))]
fn make_executable(_path: &Path) -> Result<(), String> {
    Ok(())
}

// runs `<binary> --version` to make sure the OS will actually execute what we downloaded
// (wrong arch, missing libc, macOS refusing an unsigned binary, ...)
async fn smoke_test(tool: Tool, binary: &Path) -> Result<(), String> {
    let mut command = hidden_command(binary);
    command
        .arg(tool.version_arg())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);

    let output = tokio::time::timeout(Duration::from_secs(60), command.output())
        .await
        .map_err(|_| format!("{} did not respond to {}", tool.label(), tool.version_arg()))?
        .map_err(|e| format!("could not run {}: {e}", tool.label()))?;

    if output.status.success() {
        Ok(())
    } else {
        Err(format!(
            "{} failed to start: {}",
            tool.label(),
            String::from_utf8_lossy(&output.stderr).trim()
        ))
    }
}

// downloads, verifies and installs `tool` into `dir`; returns the installed release tag
async fn install_into(dir: &Path, tool: Tool, progress: Progress<'_>) -> Result<String, String> {
    let specs = platform_assets(tool).ok_or_else(|| {
        format!(
            "no prebuilt {} is available for {}/{}; install it with your package manager instead",
            tool.label(),
            std::env::consts::OS,
            std::env::consts::ARCH
        )
    })?;

    let release = fetch_release(tool.release_api()).await?;

    let assets: Vec<&GithubAsset> = specs
        .iter()
        .map(|spec| {
            release
                .assets
                .iter()
                .find(|a| a.name == spec.asset_name)
                .ok_or_else(|| format!("release {} has no asset {}", release.tag_name, spec.asset_name))
        })
        .collect::<Result<_, _>>()?;

    tokio::fs::create_dir_all(dir)
        .await
        .map_err(|e| e.to_string())?;

    let grand_total: u64 = assets.iter().map(|a| a.size).sum();
    let mut done: u64 = 0;
    progress("downloading", 0, grand_total);

    // download + verify everything first, so a failure halfway leaves the old install intact
    let mut staged: Vec<(PathBuf, &AssetSpec)> = Vec::new();
    for (spec, asset) in specs.iter().zip(assets.iter()) {
        let expected = expected_hash(&release, asset).await?;
        let download_path = dir.join(format!("{}.download", spec.asset_name));
        done += download_verified(
            progress,
            &asset.browser_download_url,
            &download_path,
            &expected,
            done,
            grand_total,
        )
        .await?;
        staged.push((download_path, spec));
    }

    progress("installing", grand_total, grand_total);

    for (download_path, spec) in &staged {
        let final_path = dir.join(exe(spec.output_name));
        let tmp_path = dir.join(format!("{}.new", exe(spec.output_name)));
        let packaging = spec.packaging;
        let (src, tmp) = (download_path.clone(), tmp_path.clone());

        tokio::task::spawn_blocking(move || {
            unpack(packaging, &src, &tmp)?;
            make_executable(&tmp)
        })
        .await
        .map_err(|e| e.to_string())??;

        smoke_test(tool, &tmp_path).await.or_else(|e| {
            // ffprobe is only a helper; ffmpeg's smoke test covers the platform question
            if spec.output_name == "ffprobe" {
                Ok(())
            } else {
                let _ = std::fs::remove_file(&tmp_path);
                Err(e)
            }
        })?;

        tokio::fs::rename(&tmp_path, &final_path).await.map_err(|e| {
            format!(
                "could not replace {} (is a download still running?): {e}",
                final_path.display()
            )
        })?;
    }

    tokio::fs::write(dir.join("version.txt"), &release.tag_name)
        .await
        .map_err(|e| e.to_string())?;

    Ok(release.tag_name)
}

// ---- commands ----

#[tauri::command]
pub async fn install_download_tool(app: AppHandle, tool: Tool) -> Result<ToolStatus, String> {
    let _guard = INSTALL_LOCK.lock().await;
    let dir = tool_dir(&app, tool)?;
    let emitter = app.clone();
    let progress = move |stage: &str, downloaded: u64, total: u64| {
        emit_progress(&emitter, tool, stage, downloaded, total)
    };
    install_into(&dir, tool, &progress).await?;
    Ok(tool_status(&app, tool))
}

#[derive(Debug, Serialize, Clone)]
pub struct UpdateStatus {
    pub current_version: Option<String>,
    pub latest_version: String,
    pub needs_update: bool,
}

// only meaningful for the app-managed yt-dlp; a system copy is the package manager's job
#[tauri::command]
pub async fn check_ytdlp_update(app: AppHandle) -> Result<UpdateStatus, String> {
    let current = installed_version(&app, Tool::Ytdlp);
    let release = fetch_release(YTDLP_RELEASE_API).await?;
    let managed = matches!(
        resolve_tool(&app, Tool::Ytdlp).map(|r| r.source),
        Some(ToolSource::Managed)
    );

    Ok(UpdateStatus {
        needs_update: managed && current.as_deref() != Some(release.tag_name.as_str()),
        current_version: current,
        latest_version: release.tag_name,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // hits GitHub and downloads ~150 MB: run explicitly with
    //   cargo test --lib ytdlp_controller -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn installs_every_tool_for_this_platform() {
        let root = std::env::temp_dir().join(format!("tamaureus-tools-{}", std::process::id()));
        for tool in Tool::ALL {
            let dir = root.join(tool.dir_name());
            let tag = install_into(&dir, tool, &|_, _, _| {})
                .await
                .unwrap_or_else(|e| panic!("{} install failed: {e}", tool.label()));
            let binary = dir.join(exe(tool.managed_binary()));
            assert!(binary.is_file(), "{} missing", binary.display());
            smoke_test(tool, &binary).await.unwrap();
            println!("{} {} -> {}", tool.label(), tag, binary.display());
        }
        assert!(root.join("ffmpeg").join(exe("ffprobe")).is_file());
        let _ = std::fs::remove_dir_all(&root);
    }
}
