// Windows: a maximized window that goes fullscreen covers the whole screen, but its page still
// ends where the taskbar begins, with a black bar below. Fixed in tao 0.37.2 (tao is what tauri
// makes windows with), so this can go once tauri uses that

use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{
    GetWindowLongPtrW, GWL_STYLE, WM_NCCALCSIZE, WS_CAPTION,
};

const ID: usize = 0x7a6d; // any number that tauri doesn't use for its own

// on the main thread
pub fn fix(window: &tauri::WebviewWindow) {
    let Ok(hwnd) = window.hwnd() else { return };
    // SAFETY: the window exists, and belongs to this thread
    let _ = unsafe { SetWindowSubclass(hwnd, Some(on_message), ID, 0) };
}

unsafe extern "system" fn on_message(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    _data: usize,
) -> LRESULT {
    // It asks how much of the window is for the page, and 0 means all of it. tao takes this style
    // away in fullscreen, and only then, also from a window without decorations
    if message == WM_NCCALCSIZE
        && wparam.0 != 0
        && GetWindowLongPtrW(hwnd, GWL_STYLE) as u32 & WS_CAPTION.0 == 0
    {
        return LRESULT(0);
    }
    DefSubclassProc(hwnd, message, wparam, lparam)
}
