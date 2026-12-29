// Hotkeys: keys that work while another app is in front, as a game. The system is asked for just
// these, the app never sees what else is typed. What one does is up to the frontend, as with the
// media keys, see playerStore.ts

// On Wayland an app can't choose its keys, there the desktop does it with the user
#[cfg(target_os = "linux")]
mod portal;

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, Wry};
use tauri_plugin_global_shortcut::{Builder, GlobalShortcut, Shortcut, ShortcutState};

use crate::media_controls::send;
use crate::user_config::{read_settings, update_settings};

// what they can do, and how the desktop tells the user on Wayland
const ACTIONS: [(&str, &str); 5] = [
    ("toggle", "Play or pause"),
    ("next", "Next song"),
    ("previous", "Previous song"),
    ("volume_up", "Volume up"),
    ("volume_down", "Volume down"),
];

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Hotkey {
    keys: String,  // for the system, as "Control+Alt+KeyP"
    label: String, // for the user, as "Ctrl + Alt + P"
}

// by action
pub type Wanted = BTreeMap<String, Hotkey>;

#[derive(Default)]
struct Active {
    registered: BTreeMap<String, Shortcut>,
    problems: BTreeMap<String, String>, // the ones that don't work, and why
}

#[derive(Default)]
pub struct Hotkeys {
    // Never locked on the main thread: whoever has it waits for that one
    active: Mutex<Active>,
    #[cfg(target_os = "linux")]
    portal: portal::Portal,
}

impl Active {
    // asks the system for these, and no longer for others
    fn apply(&mut self, app: &AppHandle, wanted: &Wanted) {
        self.problems.clear();
        let Some(system) = app.try_state::<GlobalShortcut<Wry>>() else { return };

        let mut shortcuts = BTreeMap::new();
        for (action, hotkey) in wanted {
            match hotkey.keys.parse::<Shortcut>() {
                Ok(shortcut) => drop(shortcuts.insert(action.clone(), shortcut)),
                Err(_) => drop(self.problems.insert(action.clone(), "unusable".into())),
            }
        }

        self.registered.retain(|action, shortcut| {
            let stays = shortcuts.get(action) == Some(shortcut);
            if !stays {
                if let Err(e) = system.unregister(*shortcut) {
                    eprintln!("could not remove the hotkey {shortcut}: {e}");
                }
            }
            stays
        });

        for (action, shortcut) in shortcuts {
            if self.registered.contains_key(&action) {
                continue;
            }
            // not every system says so
            let result = if self.registered.values().any(|other| *other == shortcut) {
                Err("already registered".to_string())
            } else {
                let name = action.clone();
                system
                    .on_shortcut(shortcut, move |app, _, event| {
                        if event.state == ShortcutState::Pressed {
                            send(app, &name, 0.0);
                        }
                    })
                    .map_err(|e| e.to_string())
            };
            match result {
                Ok(()) => drop(self.registered.insert(action, shortcut)),
                Err(e) => {
                    eprintln!("no hotkey {shortcut}: {e}");
                    let is_taken = e.contains("already registered");
                    let problem = if is_taken { "taken" } else { "unusable" };
                    self.problems.insert(action, problem.into());
                }
            }
        }
    }
}

// on the main thread, when the app starts. It works without them, so a failure isn't one for the
// user
pub fn start(app: &AppHandle) {
    #[cfg(target_os = "linux")]
    if portal::is_wayland() {
        let app = app.clone();
        tauri::async_runtime::spawn(async move { portal::start(&app).await });
        return;
    }

    if let Err(e) = app.plugin(Builder::new().build()) {
        return eprintln!("no hotkeys: {e}");
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let hotkeys = app.state::<Hotkeys>();
        let mut active = hotkeys.active.lock().unwrap();
        active.apply(&app, &read_settings(&app).hotkeys);
    });
}

#[derive(Serialize)]
pub struct Status {
    // who chooses the keys: "app", "desktop", or "none" when there are no hotkeys
    chosen_by: &'static str,
    labels: BTreeMap<String, String>, // by action
    problems: BTreeMap<String, String>,
    // only for "desktop"
    is_set_up: bool,
    can_change: bool,
}

#[tauri::command]
pub async fn get_hotkeys(app: AppHandle) -> Status {
    #[cfg(target_os = "linux")]
    if portal::is_wayland() {
        return portal::status(&app).await;
    }

    let is_there = app.try_state::<GlobalShortcut<Wry>>().is_some();
    let hotkeys = read_settings(&app).hotkeys;
    Status {
        chosen_by: if is_there { "app" } else { "none" },
        labels: hotkeys.into_iter().map(|(action, hotkey)| (action, hotkey.label)).collect(),
        problems: app.state::<Hotkeys>().active.lock().unwrap().problems.clone(),
        is_set_up: false,
        can_change: false,
    }
}

// Without a hotkey the action has none anymore. The error is a problem, as in `Status`
#[tauri::command(async)]
pub fn set_hotkey(app: AppHandle, action: String, hotkey: Option<Hotkey>) -> Result<(), String> {
    if !ACTIONS.iter().any(|(id, _)| *id == action) {
        return Err(format!("there's no hotkey for {action}"));
    }
    let hotkeys = app.state::<Hotkeys>();
    let mut active = hotkeys.active.lock().unwrap();

    let before = read_settings(&app).hotkeys;
    let mut wanted = before.clone();
    match hotkey {
        Some(hotkey) => wanted.insert(action.clone(), hotkey),
        None => wanted.remove(&action),
    };
    active.apply(&app, &wanted);

    let result = match active.problems.get(&action) {
        Some(problem) => Err(problem.clone()),
        None => update_settings(&app, |settings| settings.hotkeys = wanted),
    };
    if result.is_err() {
        active.apply(&app, &before);
    }
    result
}

// While the user presses the keys for a hotkey: the page doesn't get those of another one
#[tauri::command(async)]
pub fn pause_hotkeys(app: AppHandle, paused: bool) {
    let wanted = if paused { Wanted::new() } else { read_settings(&app).hotkeys };
    app.state::<Hotkeys>().active.lock().unwrap().apply(&app, &wanted);
}

// The desktop asks the user for the keys, on Wayland
#[tauri::command]
pub async fn choose_desktop_hotkeys(app: AppHandle) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    return portal::choose(&app).await;
    #[cfg(not(target_os = "linux"))]
    {
        let _ = app;
        Err("only on Linux".to_string())
    }
}
