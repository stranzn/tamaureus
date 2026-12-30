// Closing the window, quitting, and what brings the window back

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use tauri::{
    AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder, Window, WindowEvent,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

#[derive(Default)]
pub struct Closing {
    unfinished: AtomicUsize, // downloads that stop when the app quits
    asking: AtomicBool,
    #[cfg(target_os = "macos")]
    hide_after_fullscreen: AtomicBool,
}

// the list of downloads is in the frontend, it tells us whenever this changes
#[tauri::command]
pub fn set_unfinished_downloads(count: usize, closing: State<'_, Closing>) {
    closing.unfinished.store(count, Ordering::SeqCst);
}

pub fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

const POPOUT: &str = "popout"; // also in capabilities/popout.json and popoutStore.ts

// The small player that stays on top of other windows. Async, as making a window in a normal
// command freezes the app on Windows
#[tauri::command]
pub async fn toggle_popout(app: AppHandle) -> Result<(), String> {
    if let Some(popout) = app.get_webview_window(POPOUT) {
        return popout.close().map_err(|e| e.to_string());
    }
    let popout = WebviewWindowBuilder::new(&app, POPOUT, WebviewUrl::App("popout.html".into()))
        .title("Tamaureus player")
        .inner_size(360.0, 500.0)
        .min_inner_size(360.0, 88.0)
        .maximizable(false)
        .minimizable(false)
        .always_on_top(true)
        .disable_drag_drop_handler()
        .visible(false); // until the page is there, see on_page_load in lib.rs
    // the same as for the main window, see lib.rs
    #[cfg(target_os = "macos")]
    let popout = popout.title_bar_style(tauri::TitleBarStyle::Overlay).hidden_title(true);
    #[cfg(not(target_os = "macos"))]
    let popout = popout.decorations(false);
    #[allow(unused_variables)]
    let popout = popout.build().map_err(|e| e.to_string())?;
    // they would be on top of the cover, the popout has its own close button
    #[cfg(target_os = "macos")]
    show_window_buttons(popout, false);
    Ok(())
}

// The red, yellow and green buttons of macOS. The main window hides them in focus mode, see
// title-bar.tsx. Only the buttons, as without its frame a window also loses the round corners and
// can't be resized
#[cfg(target_os = "macos")]
#[tauri::command]
pub fn show_window_buttons(window: tauri::WebviewWindow, visible: bool) {
    use objc2::{msg_send, runtime::AnyObject};

    let _ = window.clone().run_on_main_thread(move || {
        let Ok(ns_window) = window.ns_window() else { return };
        let ns_window = ns_window.cast::<AnyObject>();
        // NSWindowCloseButton, NSWindowMiniaturizeButton and NSWindowZoomButton
        for kind in 0..3usize {
            // SAFETY: the window exists, and this is the main thread. A button can be missing
            unsafe {
                let button: *mut AnyObject = msg_send![ns_window, standardWindowButton: kind];
                if !button.is_null() {
                    let _: () = msg_send![button, setHidden: !visible];
                }
            }
        }
    });
}

pub fn on_event(window: &Window, event: &WindowEvent) {
    if window.label() != POPOUT {
        on_main_event(window, event);
    } else if let WindowEvent::Destroyed = event {
        let _ = window.app_handle().emit("popout_closed", ());
    }
}

// from the media controls
#[cfg(target_os = "linux")]
pub fn quit(app: &AppHandle) {
    if may_quit(app) {
        app.exit(0);
    }
}

// false = there are unfinished downloads. The user is asked, and it quits if that's fine
fn may_quit(app: &AppHandle) -> bool {
    let closing = app.state::<Closing>();
    let count = closing.unfinished.load(Ordering::SeqCst);
    if count == 0 {
        return true;
    }
    // tried again while the question is open
    if closing.asking.swap(true, Ordering::SeqCst) {
        return false;
    }

    let text = if count == 1 {
        "1 download isn't finished. It starts again the next time you open the Download page.".to_string()
    } else {
        format!("{count} downloads aren't finished. They start again the next time you open the Download page.")
    };
    let app = app.clone();
    // not on this thread: macOS waits for our answer on it
    std::thread::spawn(move || {
        show(&app);
        let mut question = app
            .dialog()
            .message(text)
            .title("Close Tamaureus?")
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(
                "Close anyway".to_string(),
                "Keep it open".to_string(),
            ));
        if let Some(window) = app.get_webview_window("main") {
            question = question.parent(&window);
        }
        let close = question.blocking_show();
        app.state::<Closing>().asking.store(false, Ordering::SeqCst);
        if close {
            app.exit(0);
        }
    });
    false
}

// Closing the window quits, except on macOS: apps there stay open, and the music goes on
#[cfg(not(target_os = "macos"))]
fn on_main_event(window: &Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        if !may_quit(window.app_handle()) {
            api.prevent_close();
        } else if let Some(popout) = window.get_webview_window(POPOUT) {
            // it can't do anything alone, and would keep the app running
            let _ = popout.close();
        }
    }
}

// asks macOS, as tauri already says no when the animation out of fullscreen starts. The window
// can't be hidden before that's over
#[cfg(target_os = "macos")]
fn fills_screen(window: &Window) -> bool {
    const FULLSCREEN: usize = 1 << 14; // NSWindowStyleMaskFullScreen
    let Ok(ns_window) = window.ns_window() else { return false };
    // SAFETY: it's the window this event is about, and events come on the main thread
    let style: usize =
        unsafe { objc2::msg_send![ns_window.cast::<objc2::runtime::AnyObject>(), styleMask] };
    style & FULLSCREEN != 0
}

#[cfg(target_os = "macos")]
fn on_main_event(window: &Window, event: &WindowEvent) {
    let closing = window.state::<Closing>();
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            // hiding a fullscreen window leaves an empty black screen
            if window.is_fullscreen().unwrap_or(false) {
                closing.hide_after_fullscreen.store(true, Ordering::SeqCst);
                let _ = window.set_fullscreen(false);
            } else {
                let _ = window.hide();
            }
        }
        WindowEvent::Resized(_)
            if closing.hide_after_fullscreen.load(Ordering::SeqCst) && !fills_screen(window) =>
        {
            closing.hide_after_fullscreen.store(false, Ordering::SeqCst);
            let _ = window.hide();
        }
        _ => {}
    }
}

// the usual menu, and "Settings" in it
#[cfg(target_os = "macos")]
pub fn menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};

    let menu = Menu::default(app)?;
    let settings = MenuItem::with_id(app, "settings", "Settings…", true, Some("Cmd+,"))?;
    if let Some(app_menu) = menu.items()?.first().and_then(|item| item.as_submenu()) {
        // below "About"
        app_menu.insert_items(&[&settings, &PredefinedMenuItem::separator(app)?], 2)?;
    }
    Ok(menu)
}

// Cmd+Q, "Quit" in the Dock and logging out don't close the window first, macOS asks the app's
// delegate whether it's fine. The one of tauri doesn't answer that, so this adds it
#[cfg(target_os = "macos")]
pub fn ask_before_quitting(app: &AppHandle) {
    use objc2::ffi::{class_addMethod, object_getClass};
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
    use objc2::{sel, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSApplicationTerminateReply};
    use std::sync::OnceLock;

    static APP: OnceLock<AppHandle> = OnceLock::new();

    extern "C-unwind" fn should_terminate(
        _this: &AnyObject,
        _cmd: Sel,
        _sender: *mut AnyObject,
    ) -> NSApplicationTerminateReply {
        match APP.get() {
            Some(app) if !may_quit(app) => NSApplicationTerminateReply::TerminateCancel,
            _ => NSApplicationTerminateReply::TerminateNow,
        }
    }

    let Some(main_thread) = MainThreadMarker::new() else { return };
    let ns_app = NSApplication::sharedApplication(main_thread);
    let Some(delegate) = ns_app.delegate() else { return };
    let _ = APP.set(app.clone());

    // SAFETY: the function has the arguments and the result that "Q@:@" describes, and the
    // class of an object that exists is valid
    unsafe {
        let class = object_getClass(Retained::as_ptr(&delegate).cast::<AnyObject>());
        class_addMethod(
            class as *mut AnyClass,
            sel!(applicationShouldTerminate:),
            std::mem::transmute::<
                extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject) -> NSApplicationTerminateReply,
                Imp,
            >(should_terminate),
            c"Q@:@".as_ptr(),
        );
    }
    // set again, in case it remembers what the delegate can do
    ns_app.setDelegate(Some(&delegate));
}
