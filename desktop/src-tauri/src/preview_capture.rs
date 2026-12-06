//! One picture of what the preview window is showing, as PNG bytes.
//!
//! Each platform's own webview takes the picture (WebKitGTK, WKWebView, WebView2), so it shows the page
//! only: no other window, no screen recording permission, nothing outside the preview window. Every
//! function here must be called on the main thread (preview.rs calls them from `with_webview`) and
//! calls `done` exactly once, with `None` when the webview could not produce a picture.

/// Receives the PNG, or `None` when no picture could be taken.
pub type Done = Box<dyn FnOnce(Option<Vec<u8>>) + Send + 'static>;

#[cfg(target_os = "linux")]
pub fn capture(view: webkit2gtk::WebView, done: Done) {
    use webkit2gtk::{SnapshotOptions, SnapshotRegion, WebViewExt};

    view.snapshot(SnapshotRegion::Visible, SnapshotOptions::NONE, None::<&gio::Cancellable>, move |result| {
        let png = result.ok().and_then(|surface| {
            let image = cairo::ImageSurface::try_from(surface).ok()?;
            let mut out = Vec::new();
            image.write_to_png(&mut out).ok()?;
            Some(out)
        });
        done(png);
    });
}

/// `view` is the WKWebView Tauri hands out for the preview window.
#[cfg(target_os = "macos")]
pub fn capture(view: *mut std::ffi::c_void, done: Done) {
    use block2::RcBlock;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError};
    use objc2_web_kit::WKWebView;
    use std::cell::Cell;

    let view = view.cast::<WKWebView>();
    if view.is_null() {
        done(None);
        return;
    }
    let done = Cell::new(Some(done));
    let handler = RcBlock::new(move |image: *mut NSImage, _error: *mut NSError| {
        // SAFETY: WebKit passes either a valid NSImage or nil, and the image lives for this call.
        let png = unsafe { image.as_ref() }.and_then(|image| {
            let tiff = image.TIFFRepresentation()?;
            let bitmap = NSBitmapImageRep::imageRepWithData(&tiff)?;
            // SAFETY: an empty properties dictionary is valid for every file type.
            let data = unsafe { bitmap.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }?;
            Some(data.to_vec())
        });
        if let Some(done) = done.take() {
            done(png);
        }
    });
    // SAFETY: `view` is the live WKWebView of the preview window and this runs on the main thread.
    // A nil configuration takes the visible part of the page at the view's own size.
    unsafe { (*view).takeSnapshotWithConfiguration_completionHandler(None, &handler) };
}

#[cfg(target_os = "windows")]
pub fn capture(controller: webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller, done: Done) {
    use std::sync::{Arc, Mutex};
    use webview2_com::CapturePreviewCompletedHandler;
    use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG;
    use windows::Win32::System::Com::{IStream, STATFLAG_NONAME, STATSTG, STREAM_SEEK_SET};
    use windows::Win32::UI::Shell::SHCreateMemStream;

    /// A picture larger than this is not read back.
    const MAX_BYTES: u64 = 48 * 1024 * 1024;

    fn read_all(stream: &IStream) -> Option<Vec<u8>> {
        let mut stat = STATSTG::default();
        // SAFETY: `stat` is a valid out value and the stream is the in-memory one created below.
        unsafe { stream.Stat(&mut stat, STATFLAG_NONAME) }.ok()?;
        if stat.cbSize == 0 || stat.cbSize > MAX_BYTES {
            return None;
        }
        // SAFETY: seeking an in-memory stream to its start.
        unsafe { stream.Seek(0, STREAM_SEEK_SET, None) }.ok()?;
        let mut out = vec![0u8; usize::try_from(stat.cbSize).ok()?];
        let mut filled = 0usize;
        while filled < out.len() {
            let mut read = 0u32;
            let rest = &mut out[filled..];
            let want = u32::try_from(rest.len()).unwrap_or(u32::MAX);
            // SAFETY: `rest` is writable for `want` bytes and `read` is a valid out value.
            let result = unsafe { stream.Read(rest.as_mut_ptr().cast(), want, Some(&mut read)) };
            if result.is_err() || read == 0 {
                return None;
            }
            filled += read as usize;
        }
        Some(out)
    }

    let done = Arc::new(Mutex::new(Some(done)));
    let finish = {
        let done = done.clone();
        move |png: Option<Vec<u8>>| {
            if let Some(done) = done.lock().ok().and_then(|mut slot| slot.take()) {
                done(png);
            }
        }
    };
    let started = (|| -> windows::core::Result<()> {
        // SAFETY: the controller is the live WebView2 of the preview window and this runs on the main thread.
        let core = unsafe { controller.CoreWebView2() }?;
        // SAFETY: an empty in-memory stream.
        let stream: IStream = unsafe { SHCreateMemStream(None) }.ok_or_else(windows::core::Error::from_thread)?;
        let written = stream.clone();
        let finish = finish.clone();
        let handler = CapturePreviewCompletedHandler::create(Box::new(move |result| {
            finish(if result.is_ok() { read_all(&written) } else { None });
            Ok(())
        }));
        // SAFETY: the stream and the handler outlive the call; WebView2 keeps its own references.
        unsafe { core.CapturePreview(COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG, &stream, &handler) }
    })();
    if started.is_err() {
        finish(None);
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
pub fn capture(_view: (), done: Done) {
    done(None);
}
