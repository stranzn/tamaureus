// Hotkeys on Wayland: the desktop shows its own window where the user chooses the keys, and
// remembers them. See
// https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.GlobalShortcuts.html

use super::{Hotkeys, Status, ACTIONS};
use crate::media_controls::send;
use crate::user_config::{read_settings, update_settings};
use futures_util::StreamExt;
use mpris_server::zbus::zvariant::{ObjectPath, OwnedObjectPath, OwnedValue, Structure, Value};
use mpris_server::zbus::{self, Connection, Proxy};
use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

const PORTAL: &str = "org.freedesktop.portal.Desktop";
const PATH: &str = "/org/freedesktop/portal/desktop";
const SHORTCUTS: &str = "org.freedesktop.portal.GlobalShortcuts";

type Options<'a> = HashMap<&'a str, Value<'a>>;
type Labels = BTreeMap<String, String>;

// the keys are only there for as long as this is
struct Session {
    connection: Connection,
    path: OwnedObjectPath,
}

#[derive(Default)]
pub struct Portal {
    // locked while the user is asked, so they only are once
    session: tokio::sync::Mutex<Option<Session>>,
    labels: Mutex<Option<Labels>>, // None = not set up
}

pub fn is_wayland() -> bool {
    let is_set = |name| std::env::var_os(name).is_some_and(|value| !value.is_empty());
    is_set("WAYLAND_DISPLAY") || std::env::var("XDG_SESSION_TYPE").is_ok_and(|t| t == "wayland")
}

async fn shortcuts(connection: &Connection) -> zbus::Result<Proxy<'static>> {
    Proxy::new(connection, PORTAL, PATH, SHORTCUTS).await
}

// fails when this desktop has no hotkeys for apps
async fn version(connection: &Connection) -> zbus::Result<u32> {
    shortcuts(connection).await?.get_property("version").await
}

fn new_token() -> String {
    static COUNT: AtomicU32 = AtomicU32::new(0);
    format!("tamaureus{}", COUNT.fetch_add(1, Ordering::Relaxed))
}

// The answer comes later, as a signal from an object with a name that's known before. None = the
// user said no
async fn ask<B>(
    connection: &Connection,
    method: &str,
    arguments: impl FnOnce(String) -> B,
) -> zbus::Result<Option<HashMap<String, OwnedValue>>>
where
    B: serde::Serialize + zbus::zvariant::DynamicType,
{
    let token = new_token();
    let sender = connection.unique_name().map(|name| name.as_str()).unwrap_or_default();
    let sender = sender.trim_start_matches(':').replace('.', "_");
    let request = Proxy::new(
        connection,
        PORTAL,
        format!("{PATH}/request/{sender}/{token}"),
        "org.freedesktop.portal.Request",
    )
    .await?;
    let mut answers = request.receive_signal("Response").await?;

    shortcuts(connection).await?.call_method(method, &arguments(token)).await?;
    let answer = answers.next().await.ok_or(zbus::Error::InvalidReply)?;
    let (code, results): (u32, HashMap<String, OwnedValue>) = answer.body().deserialize()?;
    match code {
        0 => Ok(Some(results)),
        1 => Ok(None),
        _ => Err(zbus::Error::Failure(format!("the desktop refused {method}"))),
    }
}

// from a list of (action, details). The ones without keys aren't in it
fn read_labels(list: &Value) -> Labels {
    let Value::Array(list) = list else { return Labels::new() };
    let read = |item: &Value| {
        let Value::Structure(item) = item else { return None };
        let [Value::Str(action), Value::Dict(details)] = item.fields() else { return None };
        let label: String = details.get(&"trigger_description").ok()??;
        (!label.is_empty()).then(|| (action.to_string(), label))
    };
    list.iter().filter_map(read).collect()
}

fn show(app: &AppHandle, labels: Option<Labels>) {
    *app.state::<Hotkeys>().portal.labels.lock().unwrap() = labels;
    let _ = app.emit("hotkeys_changed", ());
}

// The user is asked, unless the desktop remembers the keys. None = they said no
async fn connect(app: &AppHandle) -> zbus::Result<Option<(Session, Labels)>> {
    // its own connection: the name of the app has to be the first thing the desktop hears on it.
    // Older ones don't have this, and look at how the app was started
    let connection = Connection::session().await?;
    let registry = Proxy::new(&connection, PORTAL, PATH, "org.freedesktop.host.portal.Registry");
    let name = app.package_info().name.as_str();
    if let Err(e) = registry.await?.call_method("Register", &(name, Options::new())).await {
        eprintln!("could not tell the desktop which app the hotkeys are for: {e}");
    }

    let created = ask(&connection, "CreateSession", |token| {
        (Options::from([
            ("handle_token", token.into()),
            ("session_handle_token", new_token().into()),
        ]),)
    });
    let Some(created) = created.await? else { return Ok(None) };
    let path = match created.get("session_handle").map(|value| &**value) {
        Some(Value::Str(path)) => ObjectPath::try_from(path.as_str())?.into(),
        Some(Value::ObjectPath(path)) => path.to_owned().into(),
        _ => return Err(zbus::Error::InvalidReply),
    };
    let session = Session { connection, path };

    // before it's asked for the keys, so nothing is missed
    let proxy = shortcuts(&session.connection).await?;
    let mut pressed = proxy.receive_signal("Activated").await?;
    let mut changed = proxy.receive_signal("ShortcutsChanged").await?;

    let bound = ask(&session.connection, "BindShortcuts", |token| {
        let list: Vec<(&str, Options)> = ACTIONS
            .iter()
            .map(|(action, text)| (*action, Options::from([("description", (*text).into())])))
            .collect();
        (session.path.clone(), list, "", Options::from([("handle_token", token.into())]))
    });
    let bound = match bound.await {
        Ok(Some(bound)) => bound,
        other => {
            close(&session).await;
            return other.map(|_| None);
        }
    };
    let labels = bound.get("shortcuts").map(|list| read_labels(list)).unwrap_or_default();

    let app = app.clone();
    let own_path = session.path.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::select! {
                Some(signal) = pressed.next() => {
                    let body = signal.body();
                    let Ok((path, action, _, _)) =
                        body.deserialize::<(ObjectPath, String, u64, HashMap<String, OwnedValue>)>()
                    else { continue };
                    if path == *own_path {
                        send(&app, &action, 0.0);
                    }
                }
                Some(signal) = changed.next() => {
                    let body = signal.body();
                    let Ok(body) = body.deserialize::<Structure>() else { continue };
                    if let [Value::ObjectPath(path), list] = body.fields() {
                        if *path == *own_path {
                            show(&app, Some(read_labels(list)));
                        }
                    }
                }
                else => break,
            }
        }
    });
    Ok(Some((session, labels)))
}

async fn close(session: &Session) {
    let interface = "org.freedesktop.portal.Session";
    let path = session.path.as_str();
    let _ = session.connection.call_method(Some(PORTAL), path, Some(interface), "Close", &()).await;
}

// When the app starts. Not before the user set them up once, as the desktop may ask them now
pub async fn start(app: &AppHandle) {
    if !read_settings(app).desktop_hotkeys {
        return;
    }
    let hotkeys = app.state::<Hotkeys>();
    let mut session = hotkeys.portal.session.lock().await;
    match connect(app).await {
        Ok(Some((new, labels))) => {
            *session = Some(new);
            show(app, Some(labels));
        }
        Ok(None) => {}
        Err(e) => eprintln!("no hotkeys: {e}"),
    }
}

pub async fn status(app: &AppHandle) -> Status {
    let version = match Connection::session().await {
        Ok(connection) => version(&connection).await.ok(),
        Err(_) => None,
    };
    let labels = app.state::<Hotkeys>().portal.labels.lock().unwrap().clone();
    Status {
        chosen_by: if version.is_some() { "desktop" } else { "none" },
        is_set_up: labels.is_some(),
        // older ones only ask once, after that it's in the desktop's settings
        can_change: labels.is_none() || version.is_some_and(|version| version >= 2),
        labels: labels.unwrap_or_default(),
        problems: BTreeMap::new(),
    }
}

pub async fn choose(app: &AppHandle) -> Result<(), String> {
    let hotkeys = app.state::<Hotkeys>();
    let mut session = hotkeys.portal.session.lock().await;
    if let Some(session) = &*session {
        let proxy = shortcuts(&session.connection).await.map_err(|e| e.to_string())?;
        // what was changed comes as a signal
        let arguments = (&session.path, "", Options::new());
        proxy.call_method("ConfigureShortcuts", &arguments).await.map_err(|e| e.to_string())?;
        return Ok(());
    }
    if let Some((new, labels)) = connect(app).await.map_err(|e| e.to_string())? {
        *session = Some(new);
        show(app, Some(labels));
        update_settings(app, |settings| settings.desktop_hotkeys = true)?;
    }
    Ok(())
}
